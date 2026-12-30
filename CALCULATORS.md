# Utilities: Calculators

Open **Utilities → Calculators**. Categorized view groups math, unit conversion,
finance and date tools. **Show all tools** displays individual cards. Search,
favorites and recents work for each calculator.

## Math

- **Basic and scientific** evaluates arithmetic, powers, percentages,
  factorials, trigonometric and other functions. Use explicit multiplication
  such as `2 * pi`. Select degrees or radians for trigonometry. `ans` refers
  to the last result in the current session.
- **Percentage calculator** handles percentage of a value, ratios, percentage
  change and percentage difference.
- **Number base converter** converts signed binary, octal, decimal and
  hexadecimal integers and supports bitwise operations. NOT and signed
  shifts use arbitrary-precision two’s-complement semantics.

## Conversions

Convert length, mass, area, volume, speed, temperature and time. The storage
converter distinguishes decimal units such as GB from binary units such as GiB.
US gallons and cups are used for volume.

## Finance

Compound growth assumes a constant nominal annual rate and contributions at
the end of each compounding period. Loan estimates assume a fixed annual rate
and equal monthly payments. Fees and taxes are excluded. Currency selection
changes formatting only. Results are estimates for planning.

## Dates

Date differences and shifts use UTC. A day is 24 hours and a week is seven
days. Date shifts support whole minutes.

All calculations run in the browser. The expression calculator uses a bounded
parser without executing input as code. Results use JavaScript floating-point
arithmetic except for integer base and bitwise operations.

## Verification

```bash
cd Frontend
node --experimental-strip-types tests/calculators.test.mjs
npx tsc --noEmit
```

The test command uses Node 22 or newer.
