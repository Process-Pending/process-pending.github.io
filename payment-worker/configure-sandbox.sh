#!/bin/bash
set -eu
cd "$(dirname "$0")"
if [ -e .dev.vars ]; then
  echo ".dev.vars already exists. Move it to a secure location before creating a new one." >&2
  exit 1
fi
if [ ! -r /dev/tty ]; then
  echo "Run this script in an interactive terminal." >&2
  exit 1
fi
umask 077
printf 'PayPal sandbox client ID: ' > /dev/tty
IFS= read -r client_id < /dev/tty
printf 'PayPal sandbox client secret (hidden): ' > /dev/tty
IFS= read -r -s client_secret < /dev/tty
printf '\n' > /dev/tty
if ! [[ "$client_id" =~ ^[A-Za-z0-9_+/.=-]+$ && "$client_secret" =~ ^[A-Za-z0-9_+/.=-]+$ ]]; then
  echo "Unexpected credential format. No file was written." >&2
  exit 1
fi
set -C
printf 'PAYPAL_CLIENT_ID="%s"\nPAYPAL_CLIENT_SECRET="%s"\n' "$client_id" "$client_secret" > .dev.vars
unset client_secret client_id
echo "Saved local credentials to payment-worker/.dev.vars (owner access only, ignored by Git)."
