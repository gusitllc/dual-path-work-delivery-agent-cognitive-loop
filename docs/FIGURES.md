# Figures

Mermaid diagrams for *Dual-Path Work Delivery into an Agent Cognitive Loop*. Each renders on any Mermaid-aware viewer (GitHub, VS Code, mermaid.live).

## Figure 1 — Dual-path delivery and independent verification

The spine of the mechanism: an ask opens the durable chain, is delivered on the lossy fast path, is executed in the act phase, and is independently policed by the watchdog. Note that fast-path *loss* (right branch) does not lose the work — the durable chain is intact.

```mermaid
flowchart TD
  A[Inbound ask on comms surface] --> B[Open durable work-chain\nidempotent on origin_ask_ref]
  B --> C{Fast path: resolve engine\nfrom shared carrier}
  C -- resident --> D[pushItem to volatile queue\nbest-effort, no ack]
  C -- ABSENT --> E[return false\nnothing retried]
  D --> F[PERCEIVE: consume item]
  F --> G[ACT: dispatch workHandlers type]
  G --> H[handler posts ATTESTABLE 'picked up' note]
  E -. delivery lost, chain intact .-> W
  H --> W[[Durable chain: hub task + progress notes]]
  W --> V{Watchdog: newest note\nolder than window?}
  V -- stale & not escalated this crossing --> X[Escalate once + stamp]
  V -- fresh / already escalated --> Y[skip]
```

**Caption.** Transport and truth are separated. The queue is a latency optimization; the chain is the record of truth. Two failure directions — a dropped delivery and a fabricated completion — both converge on the watchdog reading the durable trail.

## Figure 2 — Shared-carrier resolution and soft-fail ladder

How `enqueueFast` finds the resident engine and why every failure returns `false` rather than throwing.

```mermaid
flowchart LR
  S[enqueueFast] --> R1{configBridge.attentionEngine\nhas pushItem?}
  R1 -- yes --> P[pushItem]
  R1 -- no --> R2{personaServices.attentionEngine?}
  R2 -- yes --> P
  R2 -- no --> R3{globalThis.__personaServices?}
  R3 -- yes --> P
  R3 -- no --> F[return false — soft-fail]
  P -- throws --> F
  P -- returns true --> OK[delivered]
```

**Caption.** Because both parties are co-resident, delivery is a plain function call — no HTTP loopback. A missing engine is an ordinary, expected outcome, not an error.

## Figure 3 — Window-crossing escalation over time

The once-per-crossing dedup, and why it re-fires after a genuine sign of life. The cutoff is `now − staleness_window` and moves with the clock.

```mermaid
sequenceDiagram
    participant W as Watchdog (periodic)
    participant C as Chain (last_escalated_at)
    W->>C: sweep @ t0 (newest note recent) → not stale → skip
    W->>C: sweep @ t1 (stale, never escalated) → ESCALATE, stamp t1
    W->>C: sweep @ t1+ε (same window) → last_esc ≥ cutoff → skip (no spam)
    Note over C: persona posts a REAL progress note @ t2
    W->>C: sweep @ t2+ (note recent) → not stale → skip
    Note over C: work stalls again
    W->>C: sweep @ t3 (cutoff now > t1) → last_esc < cutoff → RE-ESCALATE, stamp t3
```

**Caption.** A boolean "escalated" flag cannot produce this behavior: it either latches forever or must be racily cleared. One stored timestamp compared to one moving cutoff yields both "fire once now" and "fire again on the next staleness episode".

## Figure 4 — Cognitive loop and the extensible handler registry

Where the act phase dispatches, and how unknown types and thrown errors are contained.

```mermaid
flowchart TD
  P[PERCEIVE: consumeNextItem] --> Q{item present?}
  Q -- no --> Idle[idle tick]
  Q -- yes --> R[REASON: process]
  R --> PL[PLAN: acquire focus]
  PL --> AC{ACT: registry has handler for item.type?}
  AC -- no --> NO[no-op passthrough — type unchanged]
  AC -- yes --> H["await handler(persona,item) — errors caught → ok:false"]
  H --> RF[REFLECT: release focus, emit cycle:complete]
  NO --> RF
```

**Caption.** New work types are added by writing `registry[type] = fn` — no loop change. A handler cannot crash the loop, and an unknown type is a safe no-op, preserving prior behavior.

## Figure 5 — Anti-fabrication: liveness vs. completion

Two distinct artifact kinds, two distinct calls. The pickup handler can only produce the left kind.

```mermaid
flowchart LR
  subgraph Pickup handler (reflexive, cheap)
    A[consume item] --> B[postProgress 'picked up'\nATTESTABLE liveness]
  end
  subgraph Genuine closure (attested work only)
    D[closeTaskFromAsk] --> E[resolution note + status=closed]
  end
  B -. cannot call .-x D
  W{Watchdog} -- reads --> B
  W -- silenced only by --> E
  F[LLM hallucinates 'done'] -. no durable artifact .-x W
```

**Caption.** Because the handler is structurally unable to write a completion artifact, a hallucinated "done" produces nothing durable and cannot silence the watchdog. Only a genuine resolution closes the chain.