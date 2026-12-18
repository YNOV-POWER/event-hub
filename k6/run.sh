#!/usr/bin/env bash
# Runs one k6 test of the campaign with the official k6 Docker image, on the Docker Compose network of the stack.
#
#   USER_PASSWORD='<seed password>' ./run.sh <smoke|load|stress|spike|breakpoint> [extra k6 run arguments]
#
# Environment: USER_PASSWORD (required except for breakpoint catalogue/pages), BASE_URL, FRONT_URL, CAMPAIGN,
# K6_IMAGE, K6_NETWORK, and every test variable documented in README.md (LOAD_DURATION, BREAKPOINT_TARGET...).
# The end-of-test summary is exported to results/<test>-<UTC timestamp>.json.
set -euo pipefail

TEST="${1:?usage: ./run.sh <smoke|load|stress|spike|breakpoint> [k6 run arguments]}"
shift

cd "$(dirname "$0")"
if [[ ! -f "src/${TEST}.ts" ]]; then
  echo "Unknown test: ${TEST} (expected one of: $(cd src && ls -- *.ts | sed 's/\.ts$//' | tr '\n' ' '))" >&2
  exit 2
fi

K6_IMAGE="${K6_IMAGE:-grafana/k6:2.4.0}"
K6_NETWORK="${K6_NETWORK:-event-hub_default}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
SUFFIX="${BREAKPOINT_TARGET:+-${BREAKPOINT_TARGET}}"
SUMMARY="results/${TEST}${SUFFIX}-${STAMP}.json"
mkdir -p results

# Only the variables below are forwarded to the container (`-e NAME` copies the host value when it is set).
FORWARDED_VARS=(
  USER_PASSWORD REQUEST_TIMEOUT
  NOMINAL_CATALOGUE_RATE NOMINAL_PAGES_RATE NOMINAL_LOGIN_RATE
  LOAD_DURATION STRESS_MULTIPLIERS STRESS_HOLD SPIKE_LOGIN_RATE
  BREAKPOINT_TARGET BREAKPOINT_STEP BREAKPOINT_MAX
)
ENV_ARGS=()
for name in "${FORWARDED_VARS[@]}"; do
  if [[ -n "${!name:-}" ]]; then
    ENV_ARGS+=(-e "${name}")
  fi
done

docker run --rm \
  --network "${K6_NETWORK}" \
  --user "$(id -u):$(id -g)" \
  -v "${PWD}:/k6" -w /k6 \
  -e BASE_URL="${BASE_URL:-http://back:3000}" \
  -e FRONT_URL="${FRONT_URL:-http://front:3001}" \
  -e CAMPAIGN="${CAMPAIGN:-${TEST}${SUFFIX}-${STAMP}}" \
  "${ENV_ARGS[@]}" \
  "${K6_IMAGE}" run --no-usage-report --summary-export "${SUMMARY}" "$@" "src/${TEST}.ts"
