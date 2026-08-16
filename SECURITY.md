# Security notes

This repository is a workshop implementation, not audited production software.

## Trust model

- Ritual's TEE-backed HTTP precompile attests how an endpoint was queried; it does not make the
  endpoint's data economically true. A market creator chooses the immutable URL, jq path, target,
  and comparator. Bettors must assess that rule before staking.
- The canonical Scheduler, RitualWallet, TEE registry, HTTP precompile, and jq precompile are trusted
  Ritual Chain dependencies.
- Oracle failures, non-200 responses, malformed envelopes, executor errors, and jq failures never
  resolve to NO. After three failed attempts the market becomes refundable.

## Deliberate workshop constraints

- Execution funding is pooled under the contract's RitualWallet balance. Because market creation is
  permissionless, a production version needs per-market fee escrow, creation fees, allowlisting, or
  another anti-spam policy so one creator cannot consume shared execution funds.
- The HTTP source is singular. A production market should consider multiple independent data sources,
  disagreement rules, and a dispute or emergency process.
- Markets are returned without pagination, which is suitable only for a small workshop deployment.
- Integer division can leave sub-wei payout dust in the contract.

## Defenses implemented here

- Resolution rules and block deadlines are immutable.
- Only the canonical Scheduler can enter the resolution callback.
- External oracle/registry failures are converted into retryable states instead of reverting the
  attempt counter.
- Terminal callbacks are idempotent and cancellation of unused retries is best-effort.
- Claims are pull-based, loop-free, and follow checks-effects-interactions.
- Empty winning pools invalidate and refund rather than dividing by zero.
- The test suite covers success, every comparator boundary, retries, malformed oracle output,
  unavailable infrastructure, payout/refund behavior, and transfer failure.

Please disclose security issues privately to the repository owner rather than opening a public issue
with exploit details.
