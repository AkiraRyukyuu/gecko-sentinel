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

## Output captured 2026-12-07 20:11 UTC (2026-12-08 03:11 WIB)

Mode: **pro API (pro-api.coingecko.com)**, HTTP 200, 234 ms.

| Token | Price | 24h change | 24h volume | DEX liquidity |
|---|---|---|---|---|
| BONK | $0.000001935 | 3.15% | $1,109,287 | $1,297,609 |
| WIF | $0.1247 | -0.96% | $957,337 | $2,420,339 |
| JUP | $0.2026 | -5.26% | $4,403,639 | $3,109,515 |

Raw response:

```json
{
  "data": {
    "id": "11b59244-5d04-4580-9c2c-0bb4fc64c77f",
    "type": "simple_token_price",
    "attributes": {
      "token_prices": {
        "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263": "0.0000019347190415034128410985026739930641325207454",
        "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm": "0.12468721098507047964288",
        "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN": "0.202562802699656883390207484314575421666118648655559851886756888"
      },
      "h24_volume_usd": {
        "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263": "1109287.20748293",
        "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm": "957337.486142222",
        "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN": "4403639.28247278"
      },
      "h24_price_change_percentage": {
        "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263": "3.1542413235",
        "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm": "-0.9645261061388648",
        "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN": "-5.2613642931259825"
      },
      "total_reserve_in_usd": {
        "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263": "1297609.13225715582872421206246087468185675620864833264064222158768546667951603591566088398640539766736102256677688529329245849396059648534626828",
        "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm": "2420338.987807113383301521393984275065929216121739728035589148814320005902757865298818719425677718702664",
        "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN": "3109515.34282844267976528568290303326147735473267099293903826745150510273779689297234866691065"
      }
    }
  }
}
```
