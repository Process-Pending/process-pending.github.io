# Process Pending PayPal sandbox checkout

The default configuration is sandbox-only. A separate, disabled-by-default live configuration is included. It offers the existing £50 agreed-project deposit as a test checkout. No live payment can be taken by this Worker. The current website payment links remain unchanged.

## Local setup

Requirements are Node.js 22 or later and a PayPal REST app's **sandbox** client ID and secret.

```sh
cd /Users/garethcrompton/Documents/process-pending-paypal/payment-worker
npm ci
./configure-sandbox.sh
npm run dev
```

Enter the credentials in the terminal prompts. The secret is hidden and saved to the Git-ignored `.dev.vars` with owner-only permissions. Open http://127.0.0.1:8787/ and use a PayPal sandbox personal buyer account. Do not paste credentials into chat or commit them. Use the sandbox business account associated with the REST app. The Worker always calls PayPal's sandbox API.

## Verification

```sh
npm test
npm run check
npm audit
```

Unit tests simulate PayPal responses, including duplicate capture and a lost response. The dry run validates Worker bundling. A real sandbox approval and capture still require valid credentials and a sandbox buyer. Check the transaction in the PayPal sandbox dashboard.

## Deploy a sandbox preview

Cloudflare login is required. Use the Free plan and check the account's limits before deploying. Durable Objects use SQLite storage for per-checkout records and rate limiting.

```sh
npx wrangler login
npx wrangler deploy
npx wrangler secret put PAYPAL_CLIENT_ID
npx wrangler secret put PAYPAL_CLIENT_SECRET
```

Enter the sandbox values at the prompts. The Worker is fail-closed until configured. The generated workers.dev URL serves the preview and its API from the same origin. No DNS changes are required.

For webhook testing, register the public HTTPS URL `https://<worker-host>/api/paypal/webhook` in the same PayPal sandbox REST app. Subscribe to PAYMENT.CAPTURE.COMPLETED, PAYMENT.CAPTURE.DENIED and PAYMENT.CAPTURE.REFUNDED, then run `npx wrangler secret put PAYPAL_WEBHOOK_ID` with the registered webhook ID. Deliveries are verified with PayPal before updating stored records. Localhost cannot receive PayPal webhooks directly.

## Website integration

The preview page is in `checkout/`. The Worker serves it at its root. To use the same page on GitHub Pages in a later approved deployment, route `/api/*` on the website hostname to this Worker and publish the page at `/checkout/`. The API enforces same-origin browser requests. Verify existing Cloudflare routes before adding one. Keep the existing live deposit link until the sandbox flow has been tested.

A live launch needs a separate production configuration and review. The default configuration uses the sandbox API and SDK. The live configuration requires an explicit enable flag, live credentials and a registered webhook ID. Review production endpoints, privacy notices, retention, refunds, monitoring, abuse limits and payment reconciliation before enabling real payments.

## Behaviour and recovery

- Server-side code fixes the amount at GBP 50.00. A project reference is required and stored with the checkout.
- A random checkout ID and persistent PayPal request IDs make retries reuse the same order and capture.
- An uncertain capture is retried against the same order. Completed captures are checked for the expected amount and currency.
- A checkout whose creation is uncertain for over five hours requires manual reconciliation. Check the PayPal sandbox dashboard before starting a replacement.
- Webhook event IDs are deduplicated. Failed verification is rejected. Webhooks without an identifiable order are retried by PayPal.
- Records are held in Durable Objects. There is no administrative search interface yet. Use the PayPal dashboard for transaction lookup. Define a retention and deletion policy before production.
- Roll back a preview deployment with `npx wrangler rollback` to the previous Worker version where available. For a first deployment, remove its route or disable the Worker. Do not delete storage while reconciliation is outstanding.

## Live deployment checklist

The website's deposit links point to `/checkout/` in this branch. Keep these changes unpublished until the Worker is ready. The existing hosted PayPal link remains available as a checkout fallback.

1. Sign in with `npx wrangler login`. Confirm the account and Free plan with `npx wrangler whoami`. Check existing Cloudflare routes before deploying.
2. Review `wrangler.live.jsonc`. Deploy with `npx wrangler deploy --config wrangler.live.jsonc`. This creates the routes with payments disabled. The routes affect the website hostname immediately, so coordinate the deployment window.
3. Enter **live** app credentials using `npx wrangler secret put PAYPAL_CLIENT_ID --config wrangler.live.jsonc` and the equivalent command for `PAYPAL_CLIENT_SECRET`. Never place secrets in Git or chat.
4. Register the live PayPal app webhook at `https://processpending.co.uk/api/paypal/webhook` for the three events above. Store its ID using `npx wrangler secret put PAYPAL_WEBHOOK_ID --config wrangler.live.jsonc`.
5. After reviewing privacy, terms, refund handling, storage retention and monitoring, change `ENABLE_LIVE_PAYMENTS` to `yes` in the live config and redeploy. Verify `/api/config` reports `live`, and check the checkout page. A real charge requires separate approval.
6. Publish the website changes to GitHub Pages and verify the deposit links. If anything fails, restore the hosted payment links and disable the Worker routes. Preserve records for reconciliation.

The sandbox and live Worker names and storage are separate. The live config has been enabled for the deployed Worker. Set `ENABLE_LIVE_PAYMENTS` to `no` and redeploy to stop new checkout activity if needed.

## Deployment record

Live Cloudflare Worker `process-pending-payments` is routed to the checkout and payment API paths. PayPal live OAuth was verified without a charge. The live app webhook is registered for capture completion, denial and refund. A real transaction and webhook delivery have not been tested.
