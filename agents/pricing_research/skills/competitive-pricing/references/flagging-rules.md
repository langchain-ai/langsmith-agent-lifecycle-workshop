# Flagging rules

Read this after the market research is back and before you flag anything. The rules below decide the flag, not judgment. Apply them to the prices the researchers returned; they don't change how research is done.

## Which prices count

- Use new, US-retail listings only. Ignore refurbished, open-box, used, and marketplace (third-party seller) listings if a researcher returned any.
- Ignore listings a researcher marked out of stock.
- A sale listing is still a usable price. Use its regular price for the median when the listing shows one; otherwise use the sale price and mark it `(sale)` in the report.
- With fewer than 3 usable prices, don't flag. Write `insufficient data` in the Flag column.

## The median and the gap

- Median of the usable prices. With an even count, average the middle two.
- Gap = `(our price - median) / median`, shown as a percentage with one decimal.

## Flags

| Gap | Flag | Recommendation |
|---|---|---|
| More than +5% | `above market` | Lower, unless the product is out of stock at TechHub |
| -10% to +5% | none | Hold |
| Below -10% | `below market` | Raise toward the median, or check that our listing is the same model |

## Override rules

These beat the table. Apply them first.

1. A newer model announced or released in the last 90 days: flag `model refresh`, recommend hold, and put it on the watch list.
2. Every retailer running the same promotion: flag `market-wide promo`, recommend hold until the promotion ends.
3. Never recommend a price below our cost. If you don't know the cost, say so instead of recommending a cut over 15%.
