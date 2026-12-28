import Lake
open Lake DSL
package «joern-guardrails» where
@[default_target]
lean_lib JoernGuardrails where
  moreLeanArgs := #["-DwarningAsError=true"]
lean_exe «joern-guardrails-lean» where
  root := `JoernGuardrails.Main
