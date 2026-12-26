#!/usr/bin/env python3
import argparse
import fnmatch
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path, PurePosixPath

PROBE_TIMEOUT = 300


def resolve_binary(bin_dir: Path, binary: str):
    stage_root = bin_dir.parent if bin_dir.name == "bin" else bin_dir
    directories = [bin_dir, stage_root, stage_root / "frontends" / binary / "bin"]
    if os.name == "nt":
        names = [f"{binary}.bat", f"{binary}.cmd", f"{binary}.exe", binary]
    else:
        names = [binary, f"{binary}.sh", f"{binary}.bat"]
    for directory in directories:
        for name in names:
            candidate = directory / name
            if candidate.is_file():
                return candidate
    return None


def normalize_text(text: str) -> str:
    return text.replace("\r\n", "\n").replace("\r", "\n")


def first_token(text: str):
    for line in text.splitlines():
        stripped = line.strip()
        if stripped:
            return stripped.split()[0]
    return None


def command_for(binary_path: Path, args):
    if os.name == "nt" and binary_path.suffix.lower() in (".bat", ".cmd"):
        parts = [f'"{binary_path}"']
        for arg in args:
            parts.append(f'"{arg}"' if any(char in arg for char in " \t=,;") else arg)
        return " ".join(parts)
    if os.name != "nt" and not os.access(binary_path, os.X_OK):
        return ["sh", str(binary_path), *args]
    return [str(binary_path), *args]


def run_probe(binary_path: Path, args, cwd=None):
    env = os.environ.copy()
    env["PYTHONUNBUFFERED"] = "1"
    return subprocess.run(
        command_for(binary_path, args),
        capture_output=True,
        text=True,
        timeout=PROBE_TIMEOUT,
        env=env,
        cwd=str(cwd) if cwd is not None else None,
    )


def expand_placeholders(value: str, context) -> str:
    result = value
    for key in ("FIXTURE", "CPG", "TMP"):
        replacement = context.get(key)
        if replacement is not None:
            result = result.replace(f"${key}", replacement)
    return result


def check_assertions(item_id: str, item, proc, failures):
    stdout = normalize_text(proc.stdout or "")
    stderr = normalize_text(proc.stderr or "")
    if "stdoutFirstToken" in item:
        token = first_token(stdout)
        if token != item["stdoutFirstToken"]:
            failures.append(
                f"{item_id}: first output token {token!r}, expected {item['stdoutFirstToken']!r}"
            )
    for key, text, label in (
        ("stdoutContains", stdout, "stdout"),
        ("stderrContains", stderr, "stderr"),
    ):
        for needle in item.get(key, []):
            if needle not in text:
                failures.append(f"{item_id}: {label} missing {needle!r}")
    for key, text, label in (
        ("stdoutNotContains", stdout, "stdout"),
        ("stderrNotContains", stderr, "stderr"),
    ):
        for needle in item.get(key, []):
            if needle in text:
                failures.append(f"{item_id}: {label} contains forbidden {needle!r}")


def check_json_output(item_id: str, raw_path: str, value, output, failures):
    if not isinstance(value, dict):
        if "jsonKeys" in output:
            failures.append(f"{item_id}: output {raw_path} jsonKeys mismatch")
        if output.get("arrayNonEmpty"):
            failures.append(f"{item_id}: output {raw_path} arrayNonEmpty mismatch")
        return
    if "jsonKeys" in output and sorted(value.keys()) != sorted(output["jsonKeys"]):
        failures.append(f"{item_id}: output {raw_path} jsonKeys mismatch")
    for key in output.get("arrayNonEmpty", []):
        if not isinstance(value.get(key), list) or len(value.get(key)) == 0:
            failures.append(f"{item_id}: output {raw_path} arrayNonEmpty {key}")


def check_file_output(item_id: str, raw_path: str, expanded: Path, output, failures):
    if not expanded.is_file():
        failures.append(f"{item_id}: output missing {raw_path}")
        return
    if expanded.stat().st_size == 0:
        failures.append(f"{item_id}: output empty {raw_path}")
        return
    text = normalize_text(expanded.read_text(encoding="utf-8", errors="replace"))
    for needle in output.get("contains", []):
        if needle not in text:
            failures.append(f"{item_id}: output {raw_path} missing {needle!r}")
    if "jsonKeys" in output or output.get("arrayNonEmpty"):
        try:
            value = json.loads(text)
        except Exception:
            failures.append(f"{item_id}: output {raw_path} malformed JSON")
            return
        check_json_output(item_id, raw_path, value, output, failures)


def check_directory_output(item_id: str, raw_path: str, expanded: Path, output, failures):
    if not expanded.is_dir():
        failures.append(f"{item_id}: output missing {raw_path}")
        return
    files = sorted(
        path.relative_to(expanded).as_posix()
        for path in expanded.rglob("*")
        if path.is_file()
    )
    pattern = output.get("glob")
    if pattern is not None:
        files = [rel for rel in files if fnmatch.fnmatchcase(PurePosixPath(rel).name, pattern)]
    min_files = output.get("minFiles", 1)
    if len(files) < min_files:
        failures.append(f"{item_id}: output {raw_path} matched {len(files)} files below {min_files}")
    contains = output.get("contains", [])
    if contains:
        texts = [
            normalize_text(expanded.joinpath(*rel.split("/")).read_text(encoding="utf-8", errors="replace"))
            for rel in files
        ]
        if not any(all(needle in text for needle in contains) for text in texts):
            failures.append(f"{item_id}: output {raw_path} missing {contains!r}")


def check_outputs(item_id: str, step, context, failures):
    for output in step.get("outputs", []):
        raw_path = output["path"]
        expanded = Path(expand_placeholders(raw_path, context))
        if output["kind"] == "file":
            check_file_output(item_id, raw_path, expanded, output, failures)
        else:
            check_directory_output(item_id, raw_path, expanded, output, failures)


def run_item(item_id: str, item, binary_path: Path, cwd: Path, context, failures):
    args = [expand_placeholders(value, context) for value in item.get("args", [])]
    try:
        proc = run_probe(binary_path, args, cwd=cwd)
    except subprocess.TimeoutExpired:
        failures.append(f"{item_id}: timeout after {PROBE_TIMEOUT}s")
        return
    except Exception as exc:
        failures.append(f"{item_id}: probe failed to start: {exc}")
        return
    if proc.returncode != item["exitCode"]:
        failures.append(f"{item_id}: exit {proc.returncode}, expected {item['exitCode']}")
    check_assertions(item_id, item, proc, failures)
    check_outputs(item_id, item, context, failures)


def run_commands(contract, bin_dir: Path, failures):
    commands = contract.get("commands", [])
    for item in commands:
        item_id = item["id"]
        resolved = resolve_binary(bin_dir, item["binary"])
        if resolved is None:
            failures.append(f"{item_id}: staged launcher not found under {bin_dir}")
            continue
        with tempfile.TemporaryDirectory(prefix="cli-contract-command-") as tmp_name:
            tmp_dir = Path(tmp_name).resolve()
            context = {
                "TMP": tmp_dir.as_posix(),
                "CPG": (tmp_dir / "cpg.bin").as_posix(),
                "FIXTURE": None,
            }
            run_item(item_id, item, resolved, tmp_dir, context, failures)


def write_workflow_files(workflow, context):
    for inline in workflow.get("files", []):
        target = Path(expand_placeholders(inline["path"], context))
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(inline["content"], encoding="utf-8", newline="\n")


def run_workflow_step(step, bin_dir: Path, tmp_dir: Path, context, failures):
    step_id = step["id"]
    resolved = resolve_binary(bin_dir, step["binary"])
    if resolved is None:
        failures.append(f"{step_id}: staged launcher not found under {bin_dir}")
        return
    run_item(step_id, step, resolved, tmp_dir, context, failures)


def run_workflow_steps(workflow, bin_dir: Path, tmp_dir: Path, context, failures):
    for step in workflow.get("steps", []):
        run_workflow_step(step, bin_dir, tmp_dir, context, failures)


def run_workflows(contract, bin_dir: Path, fixtures_dir: Path, failures):
    fixtures = {fixture["id"]: fixture for fixture in contract.get("fixtures", [])}
    for workflow in contract.get("workflows", []):
        workflow_id = workflow["id"]
        fixture = fixtures.get(workflow["fixture"])
        if fixture is None:
            failures.append(f"{workflow_id}: fixture {workflow['fixture']} not found")
            continue
        fixture_path = (fixtures_dir / fixture["file"]).resolve()
        if not fixture_path.is_file():
            failures.append(f"{workflow_id}: fixture missing {fixture['file']}")
            continue
        with tempfile.TemporaryDirectory(prefix="cli-contract-workflow-") as tmp_name:
            tmp_dir = Path(tmp_name).resolve()
            context = {
                "TMP": tmp_dir.as_posix(),
                "CPG": (tmp_dir / "cpg.bin").as_posix(),
                "FIXTURE": fixture_path.as_posix(),
            }
            write_workflow_files(workflow, context)
            run_workflow_steps(workflow, bin_dir, tmp_dir, context, failures)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--bin-dir", default="joern-cli/target/universal/stage/bin")
    parser.add_argument("--contract", default="guardrails/contracts/behavior/cli.json")
    parser.add_argument("--fixtures-dir", default="guardrails/contracts/cli/fixtures")
    options = parser.parse_args()
    root = Path.cwd()
    bin_dir = (root / options.bin_dir).resolve()
    contract_path = (root / options.contract).resolve()
    fixtures_dir = (root / options.fixtures_dir).resolve()
    if not contract_path.exists():
        print(f"cli contract missing: {contract_path}", file=sys.stderr)
        return 1
    try:
        contract = json.loads(contract_path.read_text(encoding="utf-8"))
    except Exception as exc:
        print(f"cli contract: invalid contract: {exc}", file=sys.stderr)
        return 1
    if not isinstance(contract, dict) or contract.get("version") != 2:
        print("cli contract: unsupported contract version", file=sys.stderr)
        return 1
    failures = []
    entries = contract.get("entries", [])
    for entry in entries:
        binary = entry["binary"]
        resolved = resolve_binary(bin_dir, binary)
        if resolved is None:
            failures.append(f"{binary}: staged launcher not found under {bin_dir}")
            continue
        try:
            proc = run_probe(resolved, entry.get("args", []))
        except Exception as exc:
            failures.append(f"{binary}: probe failed to start: {exc}")
            continue
        if proc.returncode != entry["exitCode"]:
            failures.append(f"{binary}: exit {proc.returncode}, expected {entry['exitCode']}")
        output = proc.stdout if proc.stdout.strip() else proc.stderr
        token = first_token(output)
        if token != entry["firstToken"]:
            failures.append(f"{binary}: first output token {token!r}, expected {entry['firstToken']!r}")
    run_commands(contract, bin_dir, failures)
    run_workflows(contract, bin_dir, fixtures_dir, failures)
    if failures:
        for failure in failures:
            print(f"cli contract: {failure}", file=sys.stderr)
        return 1
    commands = contract.get("commands", [])
    workflows = contract.get("workflows", [])
    print(f"cli contract: {len(entries)} probes valid")
    if commands:
        print(f"cli contract: {len(commands)} command probes valid")
    if workflows:
        print(f"cli contract: {len(workflows)} workflow probes valid")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
