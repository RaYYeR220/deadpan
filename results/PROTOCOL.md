# Protocol, written before the final runs

- Detective prompts, tools, budgets and the healthy reference are frozen at the commit that adds this file.
- They were tuned on the `zurich-geneve` trip only. `basel-lausanne` and `luzern-lugano` are held out and reported separately.
- The faults themselves were known while the prompts were written, so held-out means new trips, not new faults.
- Every trace is new: 24 faults x 3 trips plus 24 healthy runs, once with `standard` spans and once with `evidence` spans.
- **Red**: at least one span has a failing status. **Odd**: a count, a model name or a finish reason differs from separate healthy runs (`lib/signals.ts`).
- **Named**: the detective files a fault and the grader gives at least 0.5 that it is the planted one. No verdict, `unproven` and errors all count as not named.
- **False accusation**: the detective files a fault on a healthy run.
- A run is dropped only if the patient or the network failed, and every dropped run is listed.
