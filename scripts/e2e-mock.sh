#!/bin/sh
set -eu

ROOT=${1:-$(mktemp -d)}
ITEM=n:mg-mg-mg/krampus:pr:42

fail() {
  echo "E2E MOCK FAIL · $1 · root=$ROOT" >&2
  exit 1
}

[ ! -e "$ROOT/ledger.json" ] || fail "use a fresh root"
run() {
  output=$(./krampus "$@") || fail "$*"
  printf '%s\n' "$output"
}

expect_output() {
  case $output in
    *"$1"*) ;;
    *) fail "expected $1" ;;
  esac
}

check_ledger() {
  bun -e '
    const [file, id, version, status] = Bun.argv.slice(1);
    const ledger = await Bun.file(file).json();
    if (ledger.ledger_version !== Number(version) || ledger.items.find(i => i.id === id)?.status !== status)
      throw Error("expected ledger v" + version + " and " + id + " " + status);
    console.log(ledger.receipt.hash);
  ' "$ROOT/ledger.json" "$ITEM" "$1" "$2" || fail "ledger check v$1 $2"
}

MOCK=1 run audit --explain --verify --root "$ROOT"
expect_output "SELF-GRADE 8/8 PASS"
run verify --ledger "$ROOT/ledger.json" --evidence "$ROOT/evidence"
expect_output "SELF-GRADE 8/8 PASS"

MOCK=1 run forgive "$ITEM" --root "$ROOT"
expect_output "ledger v1 → v2"
CP=$(printf '%s\n' "$output" | awk '/^checkpoint cp-/ {print $2}')
[ -n "$CP" ] || fail "missing checkpoint"
first=$(check_ledger 2 forgiven)

MOCK=1 run undo forgive "$CP" --root "$ROOT"
expect_output "(identical)"
check_ledger 1 open

MOCK=1 run forgive "$ITEM" --root "$ROOT"
second=$(check_ledger 2 forgiven)
[ "$first" = "$second" ] || fail "v2 receipt hash changed"

if [ -z "${1:-}" ]; then rm -rf "$ROOT"; fi
echo "E2E MOCK PASS · root=$ROOT"
