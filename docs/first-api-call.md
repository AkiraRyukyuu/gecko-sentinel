# First API call

The first thing the agent needs is a live price for the Solana tokens it watches. One request to the CoinGecko onchain **Token Price by Token Addresses** endpoint returns price, 24h change, 24h volume and DEX liquidity for up to 30 Solana mints at once (100 on the Analyst plan).

Docs: https://docs.coingecko.com/reference/onchain-simple-price

## The call (Analyst / Pro key)

```bash
curl -s "https://pro-api.coingecko.com/api/v3/onchain/simple/networks/solana/token_price/JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN,DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263,EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm?include_24hr_vol=true&include_24hr_price_change=true&include_total_reserve_in_usd=true" \
  -H "x-cg-pro-api-key: $COINGECKO_API_KEY"
```

(Demo key: use `https://api.coingecko.com/api/v3` and the `x-cg-demo-api-key` header. Keep the key in `.env`, never in code or screenshots.)

## Same call in JavaScript (Node 20+, no packages)

```js
const mints = ['JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm'];
const url = `https://pro-api.coingecko.com/api/v3/onchain/simple/networks/solana/token_price/${mints.join(',')}?include_24hr_vol=true&include_24hr_price_change=true&include_total_reserve_in_usd=true`;
const res = await fetch(url, { headers: { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY } });
const { data } = await res.json();
console.log(data.attributes.token_prices);
```

## Output captured 2026-12-07 20:02 UTC (2026-12-08 03:02 WIB)

Mode: **keyless dev mode (no key yet). CoinGecko onchain endpoints need a key, so this run used the same onchain dataset from GeckoTerminal's public API. Re-run `npm run first-call` after adding the Analyst key to capture it from pro-api.coingecko.com.**, HTTP 200, 417 ms.

| Token | Price | 24h change | 24h volume | DEX liquidity |
|---|---|---|---|---|
| BONK | $0.000001939 | 3.31% | $1,110,545 | $1,297,898 |
| WIF | $0.1248 | -1.62% | $954,867 | $2,415,635 |
| JUP | $0.2030 | -5.07% | $4,394,165 | $3,110,967 |

Raw response:

```json
{
  "data": {
    "id": "d04cbdb0-6611-47ea-93f3-097e638c7425",
    "type": "simple_token_price",
    "attributes": {
      "token_prices": {
        "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263": "0.00000193926438860312335081601060604175832736530096",
        "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm": "0.124840386773635558990545823157314664256556198",
        "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN": "0.20297943832885114133795940268720634711818143068365282988594191"
      },
      "h24_volume_usd": {
        "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263": "1110544.57751372",
        "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm": "954867.193935499",
        "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN": "4394165.16755444"
      },
      "h24_price_change_percentage": {
        "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263": "3.3080557524",
        "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm": "-1.6247420209667123",
        "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN": "-5.066503782851363"
      },
      "total_reserve_in_usd": {
        "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263": "1297898.44518789180360385829787217468185675620864833264064222158768546667951603591566088398640539766736102256677688529329245849396059648534626828",
        "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm": "2415634.662172594251983174133984275065929216121739728035589148814320005902757865298818719425677718702664",
        "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN": "3110966.66625275538348322524990303326147735473267099293903826745150510273779689297234866691065"
      }
    }
  }
}
```
