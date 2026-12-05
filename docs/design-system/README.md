# Qedi design guide

Use this reference when building the Georgian customer app or bank console. The examples use the same merchant, amounts and payment states so the team can compare how a decision appears in each view.

![Qedi payment states, showing a reserved budget while the bank result is unknown](qedi-payment-states.png)

## Open the interactive kit

[Download the offline kit](./qedi-design-kit.zip?raw=true), extract it, and open `qedi-design-system.html` in a browser. From a repository checkout, open [the same file](./qedi-design-system.html) directly. The fonts, styles and scripts are bundled. The customer demo opens from the guide.

## Building a screen

| Task | Reference |
| --- | --- |
| Set type, spacing, colors, focus treatment or shapes | The Typography, Color, Shapes and Layout sections of the guide and [shared CSS tokens](./qedi-system.css) |
| Animate a press, shape, dialog or balance change | The Motion section of the guide and the spring tokens in [shared CSS tokens](./qedi-system.css) |
| Build a customer overview or cart approval | [Interactive customer demo](./qedi-playful.html) |
| Show a payment decision, budget change or receipt | The Payment states section and [Georgian state examples](./qedi-payments.js) |
| Show an analyst evidence view or filtered ledger | The Screen patterns section and [console examples](./qedi-guide.js) |

Use regular-weight Georgian for labels, explanations and merchant names. Set headings and amounts in Galio Bold. Use the ripple and other irregular shapes outside text and focus outlines. Pair every payment state with a written label.

For an uncertain payment, show the amount still reserved and provide a status check. The simulator example shows how an analyst inspects a matching bank record before recording the outcome. For a refund, show both the original purchase amount and the amount returned.

## Demo scope

Budget figures, merchants, receipts, rail evidence and confirmations are local fixtures. The kit illustrates interactions. Production components must obtain payment decisions and balances from the bank layer and follow the [project contracts](../../AGENTS.md#5-contracts).

Fonts: Galio Bold (`Galio-Bold.ttf`) by Mate Kharchilava, from [typeface.ge](https://typeface.ge/en/font/123+Galio), sets headings and amounts. Mersad (`Mersad.ttf`) by Nikoloz Khipashvili, from [typeface.ge](https://typeface.ge/en/font/Mersad), sets body text. Galio's metadata marks it free; Mersad's says "All rights reserved". typeface.ge has no license page yet, so confirm both with their authors before production.
