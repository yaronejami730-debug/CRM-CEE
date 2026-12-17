#!/bin/sh
# Vercel CLI dédié à Express Pare-Brise : sa session est dans ~/.vercel-express,
# indépendante du compte connecté par défaut. Usage : scripts/vercel-express.sh login | deploy --prod --yes | ls
exec vercel --global-config "$HOME/.vercel-express" "$@"
