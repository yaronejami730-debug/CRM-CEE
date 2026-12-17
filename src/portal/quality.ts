/**
 * Cheap photo-quality signals, computed on a small greyscale copy.
 *
 * These drive the green/amber/red indicators the signer sees before sending a
 * page: is it sharp, is it lit, is the sheet in frame. They are heuristics
 * tuned for paper under everyday light, not a general image-quality model, and
 * every threshold below was chosen so that a photo a person would call fine
 * shows green.
 *
 * Pure functions over a `Uint8Array` of grey values, so the same numbers come
 * out on the API (sharp) and in the browser (canvas).
 */

export type QualityLevel = 'ok' | 'warn' | 'bad';

export interface ExposureReport {
  /** Mean luminance 0..255. */
  mean: number;
  /** Share of pixels that are essentially white (blown out). */
  clippedHigh: number;
  /** Share of pixels that are essentially black. */
  clippedLow: number;
  level: QualityLevel;
}

export interface SharpnessReport {
  /**
   * Variance of a Laplacian over the image, normalised by contrast so a pale
   * page and a dark desk are judged on the same scale. Bigger is sharper.
   */
  score: number;
  level: QualityLevel;
}

/**
 * Downscale a grey image to about `targetWidth` by box averaging — the caller
 * hands us whatever size it has, and the metrics want a consistent scale so
 * their thresholds mean the same thing on every phone.
 */
export const downscaleGrey = (
  grey: Uint8Array,
  width: number,
  height: number,
  targetWidth: number,
): { grey: Uint8Array; width: number; height: number } => {
  const factor = Math.max(1, Math.floor(width / targetWidth));
  if (factor === 1) return { grey, width, height };
  const w = Math.floor(width / factor);
  const h = Math.floor(height / factor);
  const out = new Uint8Array(w * h);
  const area = factor * factor;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      const baseY = y * factor;
      const baseX = x * factor;
      for (let dy = 0; dy < factor; dy++) {
        const row = (baseY + dy) * width + baseX;
        for (let dx = 0; dx < factor; dx++) sum += grey[row + dx]!;
      }
      out[y * w + x] = sum / area;
    }
  }
  return { grey: out, width: w, height: h };
};

/** Luminance of an RGBA buffer, one byte per pixel out. */
export const rgbaToGrey = (rgba: Uint8ClampedArray | Uint8Array, pixels: number): Uint8Array => {
  const grey = new Uint8Array(pixels);
  for (let i = 0; i < pixels; i++) {
    const o = i * 4;
    grey[i] = (rgba[o]! * 299 + rgba[o + 1]! * 587 + rgba[o + 2]! * 114) / 1000;
  }
  return grey;
};

export const assessExposure = (grey: Uint8Array): ExposureReport => {
  let sum = 0;
  let high = 0;
  let low = 0;
  for (const v of grey) {
    sum += v;
    if (v >= 250) high += 1;
    else if (v <= 8) low += 1;
  }
  const n = grey.length || 1;
  const mean = sum / n;
  const clippedHigh = high / n;
  const clippedLow = low / n;
  // Paper photographed in a room lands around 140–230. Below ~90 the ink and
  // the paper start to merge; a large blown-out share means a flash or a
  // window has erased strokes.
  let level: QualityLevel = 'ok';
  if (mean < 70 || mean > 245 || clippedHigh > 0.45) level = 'bad';
  else if (mean < 95 || clippedHigh > 0.25 || clippedLow > 0.35) level = 'warn';
  return { mean, clippedHigh, clippedLow, level };
};

/** Grey copy of an RGBA buffer, keeping one pixel in `step` on each axis: cheap enough to run on a 2400 px photo. */
export const sampleGrey = (
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  step: number,
): { grey: Uint8Array; width: number; height: number } => {
  const s = Math.max(1, Math.floor(step));
  const w = Math.max(1, Math.floor(width / s));
  const h = Math.max(1, Math.floor(height / s));
  const grey = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * s * width;
    for (let x = 0; x < w; x++) {
      const o = (row + x * s) * 4;
      grey[y * w + x] = (rgba[o]! * 299 + rgba[o + 1]! * 587 + rgba[o + 2]! * 114) / 1000;
    }
  }
  return { grey, width: w, height: h };
};

/** 3×3 box blur, edges copied. Sensor noise is one pixel wide; the edges of ink are not. */
export const boxBlur3 = (grey: Uint8Array, width: number, height: number): Uint8Array => {
  const out = new Uint8Array(grey);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const i = row + x;
      out[i] =
        (grey[i - width - 1]! + grey[i - width]! + grey[i - width + 1]! +
          grey[i - 1]! + grey[i]! + grey[i + 1]! +
          grey[i + width - 1]! + grey[i + width]! + grey[i + width + 1]!) / 9;
    }
  }
  return out;
};

/**
 * Sharpness as the variance of a 3×3 Laplacian, divided by the image's
 * contrast (standard deviation) so it is not simply "how much ink is there".
 * A 3×3 box blur runs first: high-ISO noise is a one-pixel texture that the
 * raw Laplacian mistakes for detail and that would call a smeared photo
 * sharp; the blur flattens it while the edges of letters survive it.
 * Expects a ~400px-wide image: the thresholds are calibrated for that.
 */
export const assessSharpness = (grey: Uint8Array, width: number, height: number): SharpnessReport => {
  if (width < 3 || height < 3) return { score: 0, level: 'bad' };
  const g = boxBlur3(grey, width, height);
  let mean = 0;
  for (const v of g) mean += v;
  mean /= g.length;
  let variance = 0;
  for (const v of g) variance += (v - mean) * (v - mean);
  const stdev = Math.sqrt(variance / g.length) || 1;

  let lapSum = 0;
  let lapSq = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const i = row + x;
      const lap = 4 * g[i]! - g[i - 1]! - g[i + 1]! - g[i - width]! - g[i + width]!;
      lapSum += lap;
      lapSq += lap * lap;
      count += 1;
    }
  }
  const lapMean = lapSum / count;
  const lapVar = lapSq / count - lapMean * lapMean;
  // Normalised by contrast: a blurry high-contrast page and a sharp low-contrast
  // one should not trade places.
  const score = Math.sqrt(Math.max(lapVar, 0)) / stdev;
  let level: QualityLevel = 'ok';
  if (score < SHARPNESS_BAD) level = 'bad';
  else if (score < SHARPNESS_WARN) level = 'warn';
  return { score, level };
};
/**
 * Calibrated on the simulation harness (400 px copy, after the box blur):
 * sharp pages score 0,20–0,45 on the whole frame and ≥ 0,25 on the page;
 * a motion blur scores 0,04, a motion blur under noise 0,07 (frame) / 0,15 (page).
 */
export const SHARPNESS_BAD = 0.15;
export const SHARPNESS_WARN = 0.2;

/**
 * Is there a dark band crossing the inside of the quad? A page is paper from
 * edge to edge; a detector that merged two documents side by side returns a
 * quad with a strip of table running through it. The quad is sampled on a
 * grid (bilinear in its corners), slightly inset so the page's own edges do
 * not count, and the mean of each column and each row is compared with the
 * median: a run of two dark lines is a gap.
 */
export const quadHasGap = (
  grey: Uint8Array,
  width: number,
  height: number,
  corners: { topLeft: { x: number; y: number }; topRight: { x: number; y: number }; bottomRight: { x: number; y: number }; bottomLeft: { x: number; y: number } },
  grid = 48,
): boolean => {
  const inset = 0.08;
  const cols = new Float64Array(grid);
  const rows = new Float64Array(grid);
  const { topLeft: a, topRight: b, bottomRight: c, bottomLeft: d } = corners;
  for (let j = 0; j < grid; j++) {
    const v = inset + ((1 - 2 * inset) * (j + 0.5)) / grid;
    for (let i = 0; i < grid; i++) {
      const u = inset + ((1 - 2 * inset) * (i + 0.5)) / grid;
      const x = (1 - u) * (1 - v) * a.x + u * (1 - v) * b.x + u * v * c.x + (1 - u) * v * d.x;
      const y = (1 - u) * (1 - v) * a.y + u * (1 - v) * b.y + u * v * c.y + (1 - u) * v * d.y;
      const px = Math.min(width - 1, Math.max(0, Math.round(x * width)));
      const py = Math.min(height - 1, Math.max(0, Math.round(y * height)));
      const val = grey[py * width + px]!;
      cols[i] += val / grid;
      rows[j] += val / grid;
    }
  }
  const hasRun = (line: Float64Array) => {
    const sorted = Array.from(line).sort((p, q) => p - q);
    const median = sorted[Math.floor(sorted.length / 2)]!;
    const dark = median * 0.55;
    let run = 0;
    for (const v of line) {
      run = v < dark ? run + 1 : 0;
      if (run >= 2) return true;
    }
    return false;
  };
  return hasRun(cols) || hasRun(rows);
};

/**
 * The live view's light verdict. Too little light and too much are two
 * different gestures for the person holding the phone, so they are two
 * statuses: `dark` (turn a light on) and `glare` (tilt away from the window
 * or the flash). Null when the light is fine.
 */
export const exposureStatus = (report: ExposureReport): 'dark' | 'glare' | null => {
  if (report.mean < 70) return 'dark';
  if (report.mean > 245 || report.clippedHigh > 0.25) return 'glare';
  return null;
};

/** The pixels inside a normalized box (0..1), as a new grey image. */
export const cropGrey = (
  grey: Uint8Array,
  width: number,
  height: number,
  box: { x: number; y: number; width: number; height: number },
): { grey: Uint8Array; width: number; height: number } => {
  const x0 = Math.max(0, Math.min(width - 1, Math.floor(box.x * width)));
  const y0 = Math.max(0, Math.min(height - 1, Math.floor(box.y * height)));
  const x1 = Math.max(x0 + 1, Math.min(width, Math.ceil((box.x + box.width) * width)));
  const y1 = Math.max(y0 + 1, Math.min(height, Math.ceil((box.y + box.height) * height)));
  const w = x1 - x0;
  const h = y1 - y0;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) out.set(grey.subarray((y0 + y) * width + x0, (y0 + y) * width + x1), y * w);
  return { grey: out, width: w, height: h };
};

export interface GlareReport {
  /** Share of pixels at or above 250. */
  share: number;
  /** Largest connected block of saturated cells (16 px grid), as a share of the image. */
  block: number;
  level: QualityLevel;
}

/**
 * Glare and flash. Two measures, because they catch different things: the
 * overall share of white pixels (a washed-out page) and the largest connected
 * white patch (a window reflected in a laminated card, small overall but
 * erasing one field). The image is cut into 16 px cells; a cell is saturated
 * when 90 % of its pixels are, and saturated cells touching each other form a
 * block.
 */
export const assessGlare = (grey: Uint8Array, width: number, height: number, cell = 16): GlareReport => {
  const n = grey.length || 1;
  let high = 0;
  for (const v of grey) if (v >= 250) high += 1;
  const share = high / n;

  const cw = Math.max(1, Math.ceil(width / cell));
  const ch = Math.max(1, Math.ceil(height / cell));
  const sat = new Uint8Array(cw * ch);
  for (let cy = 0; cy < ch; cy++) {
    for (let cx = 0; cx < cw; cx++) {
      let count = 0;
      let total = 0;
      const yEnd = Math.min(height, (cy + 1) * cell);
      const xEnd = Math.min(width, (cx + 1) * cell);
      for (let y = cy * cell; y < yEnd; y++) {
        const row = y * width;
        for (let x = cx * cell; x < xEnd; x++) {
          total += 1;
          if (grey[row + x]! >= 250) count += 1;
        }
      }
      sat[cy * cw + cx] = total > 0 && count / total >= 0.9 ? 1 : 0;
    }
  }
  // Largest 4-connected component of saturated cells, by flood fill.
  const seen = new Uint8Array(cw * ch);
  let largest = 0;
  const stack: number[] = [];
  for (let start = 0; start < sat.length; start++) {
    if (!sat[start] || seen[start]) continue;
    let size = 0;
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      size += 1;
      const x = i % cw;
      const y = (i - x) / cw;
      const next = [x > 0 ? i - 1 : -1, x < cw - 1 ? i + 1 : -1, y > 0 ? i - cw : -1, y < ch - 1 ? i + cw : -1];
      for (const j of next) {
        if (j >= 0 && sat[j] && !seen[j]) {
          seen[j] = 1;
          stack.push(j);
        }
      }
    }
    if (size > largest) largest = size;
  }
  const block = largest / (cw * ch);
  let level: QualityLevel = 'ok';
  if (share > 0.3 || block > 0.06) level = 'bad';
  else if (share > 0.12 || block > 0.02) level = 'warn';
  return { share, block, level };
};

export interface ContrastReport {
  /** Standard deviation of luminance. */
  stdev: number;
  level: QualityLevel;
}

/** Ink against paper: a page with no contrast has nothing to read. */
export const assessContrast = (grey: Uint8Array): ContrastReport => {
  const n = grey.length || 1;
  let sum = 0;
  for (const v of grey) sum += v;
  const mean = sum / n;
  let variance = 0;
  for (const v of grey) variance += (v - mean) * (v - mean);
  const stdev = Math.sqrt(variance / n);
  let level: QualityLevel = 'ok';
  if (stdev < 16) level = 'bad';
  else if (stdev < 28) level = 'warn';
  return { stdev, level };
};

export interface FlatnessReport {
  /** Mean, spread and median of the pixels in a 2 % border around the image. */
  borderMean: number;
  borderStdev: number;
  borderMedian: number;
  /** Share of border pixels darker than 100: ink is a little, a table is a lot. */
  darkShare: number;
  /** The border is paper: a scan, a screenshot, a page filling the photo. */
  uniformLight: boolean;
}

/**
 * Is this image already the document? A photo taken on a table has a border
 * of table around the page: textured, or dark, or both. A scan, a screenshot
 * of a PDF, a photo cropped to the page has paper right up to its edge, with
 * at most some print on it. The border is a 2 % frame; its median must be
 * white and its dark pixels few. (Mean and spread alone would call a page
 * with text near the edge "not plain".)
 */
export const assessFlatness = (grey: Uint8Array, width: number, height: number, margin = 0.02): FlatnessReport => {
  const bx = Math.max(1, Math.round(width * margin));
  const by = Math.max(1, Math.round(height * margin));
  const hist = new Uint32Array(256);
  let sum = 0;
  let sq = 0;
  let n = 0;
  let dark = 0;
  for (let y = 0; y < height; y++) {
    const border = y < by || y >= height - by;
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (!border && x >= bx && x < width - bx) {
        x = width - bx - 1;
        continue;
      }
      const v = grey[row + x]!;
      hist[v] += 1;
      sum += v;
      sq += v * v;
      n += 1;
      if (v < 100) dark += 1;
    }
  }
  const mean = n ? sum / n : 0;
  const stdev = n ? Math.sqrt(Math.max(0, sq / n - mean * mean)) : 0;
  let acc = 0;
  let median = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v]!;
    if (acc >= n / 2) {
      median = v;
      break;
    }
  }
  const darkShare = n ? dark / n : 0;
  // A page with print up to its edge has 10–15 % of dark border pixels; a table under a page, 80 % or more.
  return { borderMean: mean, borderStdev: stdev, borderMedian: median, darkShare, uniformLight: median >= 200 && darkShare <= 0.2 };
};

/** Width of the straightened page under which small print becomes hard to read, per piece. */
export const MIN_PAGE_WIDTH: Record<'carte_grise' | 'attestation', { warn: number; bad: number }> = {
  // Unfolded avis d’impôt ≈ 22 cm: 900 px is about 100 dpi.
  carte_grise: { warn: 900, bad: 600 },
  // A4: 1200 px is about 100 dpi.
  attestation: { warn: 1200, bad: 800 },
};

export interface PageReport {
  sharpness: SharpnessReport;
  exposure: ExposureReport;
  glare: GlareReport;
  contrast: ContrastReport;
  resolution: QualityLevel;
  /** The worst of the checks. */
  level: QualityLevel;
  /** One line for the person, about the worst check; null when all is fine. */
  message: string | null;
}

export const PAGE_MESSAGE = {
  blurry_bad: 'Photo floue : reprenez-la en tenant le téléphone immobile',
  blurry_warn: 'Image un peu floue : vérifiez la lisibilité',
  dark: 'Photo sombre : plus de lumière, ou près d’une fenêtre',
  glare: 'Reflet : des zones sont blanches, inclinez le document',
  resolution_bad: 'Photo trop éloignée : reprenez-la de plus près',
  resolution_warn: 'Texte fin : rapprochez-vous du document',
  contrast: 'Texte peu lisible : plus de lumière, ou filtre Rehaussé',
} as const;

/**
 * Quality of the straightened page, where the text is. One pure call over a
 * grey copy; the thresholds of `assessSharpness` are calibrated for a 400 px
 * copy, so the caller hands one of about that width. `pageWidth` is the
 * page's real width in pixels (resolution is judged on that, not the copy).
 *
 * Never blocking: the caller shows the message as a chip and lets the person
 * send anyway. Only one message, the worst, so the screen stays simple.
 */
export const assessPage = (
  grey: Uint8Array,
  width: number,
  height: number,
  options: { kind: 'carte_grise' | 'attestation'; pageWidth: number },
): PageReport => {
  const sharpness = assessSharpness(grey, width, height);
  const exposure = assessExposure(grey);
  const glare = assessGlare(grey, width, height);
  const contrast = assessContrast(grey);
  const min = MIN_PAGE_WIDTH[options.kind];
  const resolution: QualityLevel = options.pageWidth < min.bad ? 'bad' : options.pageWidth < min.warn ? 'warn' : 'ok';

  // Severity order: what to fix first. Sharpness only counts as a defect when
  // there is ink to be sharp: a nearly blank page scores low on both and is
  // not blurry.
  const checks: { level: QualityLevel; message: string }[] = [];
  if (sharpness.level === 'bad' && contrast.level === 'ok') checks.push({ level: 'bad', message: PAGE_MESSAGE.blurry_bad });
  else if (sharpness.level !== 'ok' && contrast.level !== 'bad') checks.push({ level: 'warn', message: PAGE_MESSAGE.blurry_warn });
  if (exposure.mean < 70) checks.push({ level: 'bad', message: PAGE_MESSAGE.dark });
  else if (exposure.mean < 95) checks.push({ level: 'warn', message: PAGE_MESSAGE.dark });
  if (glare.level !== 'ok') checks.push({ level: glare.level, message: PAGE_MESSAGE.glare });
  if (resolution !== 'ok') checks.push({ level: resolution, message: resolution === 'bad' ? PAGE_MESSAGE.resolution_bad : PAGE_MESSAGE.resolution_warn });
  if (contrast.level !== 'ok') checks.push({ level: contrast.level, message: PAGE_MESSAGE.contrast });

  const worst = checks.find((c) => c.level === 'bad') ?? checks.find((c) => c.level === 'warn') ?? null;
  return {
    sharpness,
    exposure,
    glare,
    contrast,
    resolution,
    level: worst?.level ?? 'ok',
    message: worst?.message ?? null,
  };
};
