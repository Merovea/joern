# Deterministic simulation scope

The `dataflow-engine-scheduler` scenario drives `Engine.backwards` on a small graph built with
`MockCpg.withCustom`: two source identifiers, two sink calls, and `REACHING_DEF` edges accepted by
`EdgeValidator.isValidEdge`, so a dropped task changes the result. The test injects a deterministic
single-thread `TaskExecutionScheduler` and a shared virtual clock. Each submitted `TaskSolver` gets
a release timestamp derived from the clock and submission order; `take` advances the clock, jumps
it by a seed-dependent amount when the `clock-jump` fault is active, selects the only ready task
when one is ready, selects the highest submission order when multiple tasks are ready, and falls
back to the earliest release otherwise. The test varies sink and source order by seed, runs both
the no-jump and jump schedules, compares normalized sorted flow pairs, asserts the jump changes the
executed task order while flows remain invariant, asserts every submitted task was observed, and
closes every CPG. The graph produces no held tasks, so `HeldTaskCompletion`'s parallel path is not
entered. Other executor pools outside `Engine` (`SourcesToStartingPoints` and the slicing
package) are outside this scenario and are documented here rather than claimed as covered.

The `artifact-network` scenario is owned by the loopback `HttpServer` in
`ArtifactFetcherFaultTests`. Network is deliberately not used by the engine scenario because
`Engine.backwards` has no network behavior; this scenario owns the network fault dimension with
scripted 404, 429, 500, 503, wrong-hash, dropped-connection, and refused-port responses against a
fresh cache. A pre-existing corrupt cache file is detected by its SHA-256 hash on reuse and
re-downloaded; a download whose hash does not match is rejected before the cached target is
replaced, and the fresh-cache assertions verify that failed downloads leave no target in the cache.
Smoke runs `seeds`; `GUARDRAILS_DST_NIGHTLY=1` switches the same test to `nightlySeeds`.
