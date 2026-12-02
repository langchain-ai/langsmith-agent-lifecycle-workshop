---
name: returns-and-warranty
description: Decide whether a TechHub purchase can be returned or covered under warranty, and explain the next step. Use for any return, refund-eligibility, defect, or warranty question.
---

# Returns and warranty

## Steps

1. Identify the product and, if the customer is verified, ask `order-specialist` for order status and available dates in parallel with `product-policy-specialist` for governing terms: the Return Policy for returns/refunds and the Warranty Guide for defects.
2. Establish delivery timing before applying either window; both begin on delivery. Order and shipped dates from `get_order_status` are not delivery dates. If delivery timing or other required facts are missing, explain the rule or escalate to a human without deciding eligibility or ineligibility.
3. Work out which case applies:
   - Within the return window and unopened, or opened but eligible: a return.
   - Outside the return window but a defect inside the warranty period: a warranty claim.
   - Neither: explain why, and offer the paid repair or support option if the policy lists one.
4. If the customer wants a refund, use `request_refund` only after confirming status `Delivered` and eligibility under the refund terms, including timing and item conditions. Warranty coverage alone does not qualify for a refund; covered defects outside the return window follow the manufacturer warranty process. Escalate uncertain eligibility to a human. Refund requests pause for human approval.

## Output

- One line with the supported verdict (return, warranty claim, or not eligible), or the missing facts preventing a decision.
- The policy name and the specific term that decides it (for example, "30-day window for unopened laptops").
- The exact next step for the customer.
