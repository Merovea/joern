#!/usr/bin/env python3
import argparse
import json
import os
import subprocess
import sys
from pathlib import Path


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


def first_token(text):
    for line in text.splitlines():
        stripped = line.strip()
        if stripped:
            return stripped.split()[0]
    return None


def command_for(binary_path: Path, args):
    if os.name != "nt" and not os.access(binary_path, os.X_OK):
        return ["sh", str(binary_path), *args]
    return [str(binary_path), *args]


def run_probe(binary_path: Path, args):
    env = os.environ.copy()
    env["PYTHONUNBUFFERED"] = "1"
    return subprocess.run(
        command_for(binary_path, args),
        capture_output=True,
        text=True,
        timeout=120,
        env=env,
    )


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--bin-dir", default="joern-cli/target/universal/stage/bin")
    parser.add_argument("--contract", default="guardrails/contracts/behavior/cli.json")
    options = parser.parse_args()
    root = Path.cwd()
    bin_dir = (root / options.bin_dir).resolve()
    contract_path = (root / options.contract).resolve()
    if not contract_path.exists():
        print(f"cli contract missing: {contract_path}", file=sys.stderr)
        return 1
    contract = json.loads(contract_path.read_text(encoding="utf-8"))
    failures = []
    for entry in contract.get("entries", []):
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
    if failures:
        for failure in failures:
            print(f"cli contract: {failure}", file=sys.stderr)
        return 1
    print(f"cli contract: {len(contract.get('entries', []))} probes valid")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
