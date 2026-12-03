'# Ogxchange

Ogxchange is a Next.js App Router application for a Nigeria-focused crypto/NGN exchange. The public rates page supports customer-buy and customer-sell quote previews for configurable assets. A Supabase-backed rate engine stores source references, margins, limits, rate history, provider health, and admin changes.

## Current stage and safety

- Global CoinGecko prices are used only for asset/USDT references. USDT/NGN requires qualifying NGN P2P listings from an authorized provider adapter; Bybit, Bitget, and OKX adapters are currently explicit disconnected placeholders.
- Until an authorized P2P adapter is connected, the site reports rates as unavailable. It does not substitute a hardcoded price, CoinGecko fiat quote, or stale value and does not claim that P2P data is live.
- Customer-buy and customer-sell prices are independently configurable with fixed NGN and percentage margins. Quote calculations use scaled `BigInt` decimal arithmetic and show configured fees and NGN limits.
- Conversion is an indicative quote preview only; it does not request or create an order.
- Trading, crypto deposits, customer balances, payouts, and payment confirmations are **not implemented or enabled**. No successful transaction is simulated.
- The database seeds supported asset metadata with trading execution disabled. Quote generation does not enable settlement.
- Admin actions require an active Supabase profile with the `admin` role. API keys and the Supabase service-role key are server-only.
- Do not enable live trading until server-authoritative quote/order processing, payment-provider verification, custody/payout controls, monitoring, and operational procedures are implemented and tested.

## Local setup

Requirements: Node.js 20 or newer and npm.

1. Install packages:

   ```bash
   npm install
   ```

2. Create a Supabase project. In **Project Settings → API**, copy the project URL, publishable/anon key, and service-role key. Copy `.env.example` to `.env.local`; set the Supabase variables and optionally a CoinGecko demo key. Set a long random `CRON_SECRET` only if you configure a scheduled rate refresh. Keep `EXCHANGE_MODE=demo`.

   ```bash
   cp .env.example .env.local
   ```

   The service-role key is required by trusted server-only rate refresh/read operations. Never expose it in a `NEXT_PUBLIC_*` variable, client component, logs, or source control. The P2P adapters are not connected by adding credentials alone; implement and authorize the relevant official provider integration before enabling its source.

3. Apply both migrations in `supabase/migrations/` using the Supabase SQL Editor or Supabase CLI:

   ```bash
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   npx supabase db push
   ```

   The initial migration creates the profile/auth foundation, catalog/settings, orders, append-only ledger, payment-event deduplication, notifications, audit log, access policies, and disabled network metadata. The rate-engine migration seeds supported assets and provider configuration, adds rate history and safety controls, and keeps trading disabled.

4. Create/invite the administrator user through Supabase Auth. After verifying the user ID, provision the role from a trusted SQL Editor session (never from browser metadata):

   ```sql
   update public.profiles
   set role = 'admin', status = 'active'
   where id = 'VERIFIED_AUTH_USER_UUID';
   ```

   Set the local site URL to `http://localhost:3000` and add the local and production callback URLs in Supabase **Authentication → URL Configuration**.

5. Start the application:

   ```bash
   npm run dev
   ```

   Then visit `http://localhost:3000`.

## Rate engine and administration

- Visit `/admin` and sign in with the provisioned Supabase admin account. Admin APIs verify the active profile role and database row-level security also restricts writes.
- The dashboard configures assets, automatic/manual rates, buy/sell fixed and percentage margins, transaction limits, fees, provider priority, global freeze, P2P liquidity/listing minimums, stale timeout, and maximum movement before pause.
- Manual mode requires both customer-buy and customer-sell rates. Automatic mode calculates customer-buy as market reference plus the configured customer-buy margin, and customer-sell as market reference minus the customer-sell margin.
- The engine filters invalid/low-liquidity listings, rejects outliers around the median, honors provider priority, derives other asset/NGN references from asset/USDT × USDT/NGN, and pauses quotes on missing/stale data, unsafe market movement, or a global freeze.
- The admin dashboard’s **Refresh market data** button runs a protected refresh on demand. This project does not define a Vercel Cron schedule because Vercel Hobby limits cron jobs to once per day; that frequency is too slow for safe live quotes. To automate one-minute refreshes, use Vercel Pro or a trusted external scheduler to call `/api/rates/refresh` with `Authorization: Bearer …` using the server-only `CRON_SECRET`.
- The included Bybit, Bitget, and OKX adapters deliberately return “disconnected” until authorized API access and an approved endpoint integration are supplied. Do not mark a provider live until it passes data validation and operational checks.
- Provider health is checked whenever rates are refreshed. Customer-facing rate reads hide stale values instead of labeling them live.

## Database access model

- Customer profiles are created from Supabase Auth users with the `customer` role. Auth user metadata cannot grant staff access.
- Users can read their own profile, orders, ledger entries, and notifications. Profile updates are limited to name and phone; order, payment-event, and ledger writes have no authenticated-client write policy. Rate-management tables are admin-restricted by row-level security.
- `has_staff_role()` and `has_admin_role()` read the role from the protected profile table. Staff roles cannot be changed through the customer client. Provision or revoke the initial admin using a trusted Supabase SQL Editor session after verifying the target auth user ID; never accept an admin role from signup metadata or a browser request.
- Ledger entries are append-only and payment provider event IDs are unique per provider. These database constraints are a foundation, not a substitute for provider signature validation, idempotent server workflows, reconciliation, and payout controls.

## Checks

```bash
npm run lint
npm test
npx tsc --noEmit --incremental false --target ES2020
npm run build
```

## Deploying to Vercel

Import the repository into Vercel and set the variables from `.env.example` in the project’s environment settings, including the server-only Supabase service-role key. Configure matching Supabase Auth URLs, apply both migrations, and keep `EXCHANGE_MODE=demo`. On Vercel Hobby, refresh rates manually from the admin dashboard; one-minute scheduled refresh requires Vercel Pro or a trusted external scheduler and a server-only `CRON_SECRET`. P2P quotes remain unavailable until an authorized adapter is implemented and connected.

## Nigerian regulatory review before launch

Crypto-asset exchange, virtual-asset service, custody, payment collection, and NGN payout activities can trigger Nigerian regulatory, AML/CFT, consumer-protection, data-protection, and financial-services obligations. Obtain advice from qualified Nigerian legal/compliance professionals and confirm the applicable SEC, CBN, NFIU, tax, and privacy requirements and licensing/registration status for the actual operating model before accepting customers or funds. This project is not legal advice and does not establish regulatory approval.
# OGXchange
