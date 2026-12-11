#!/usr/bin/env bash
set -euo pipefail

APP_ID="$1"
BRANCH_NAME="$2"
AWS_PROFILE="${3:-default}"
AWS_REGION="${4:-us-east-1}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT_DIR="$(cd "${SCRIPT_DIR}/../out" && pwd)"
ZIP_FILE="${SCRIPT_DIR}/build.zip"

if [ ! -f "${OUT_DIR}/index.html" ]; then
  echo "Error: ${OUT_DIR}/index.html not found. Run 'npm run build' first." >&2
  exit 1
fi

rm -f "${ZIP_FILE}"
(cd "${OUT_DIR}" && zip -qr "${ZIP_FILE}" .)

echo "Creating Amplify deployment for app=${APP_ID} branch=${BRANCH_NAME}..."
DEPLOY_JSON=$(aws amplify create-deployment \
  --app-id "${APP_ID}" \
  --branch-name "${BRANCH_NAME}" \
  --profile "${AWS_PROFILE}" \
  --region "${AWS_REGION}" \
  --output json)

JOB_ID=$(python3 -c 'import sys, json; print(json.load(sys.stdin)["jobId"])' <<< "${DEPLOY_JSON}")
UPLOAD_URL=$(python3 -c 'import sys, json; print(json.load(sys.stdin)["zipUploadUrl"])' <<< "${DEPLOY_JSON}")

echo "Uploading artifact bundle (jobId=${JOB_ID})..."
curl -fsSL -X PUT -T "${ZIP_FILE}" -H "Content-Type: application/zip" "${UPLOAD_URL}"

echo "Starting Amplify deployment job ${JOB_ID}..."
aws amplify start-deployment \
  --app-id "${APP_ID}" \
  --branch-name "${BRANCH_NAME}" \
  --job-id "${JOB_ID}" \
  --profile "${AWS_PROFILE}" \
  --region "${AWS_REGION}" >/dev/null

for _ in {1..40}; do
  STATUS=$(aws amplify get-job \
    --app-id "${APP_ID}" \
    --branch-name "${BRANCH_NAME}" \
    --job-id "${JOB_ID}" \
    --profile "${AWS_PROFILE}" \
    --region "${AWS_REGION}" \
    --query "job.summary.status" \
    --output text)
  echo "  Job ${JOB_ID} status: ${STATUS}"
  if [ "${STATUS}" = "SUCCEED" ]; then
    rm -f "${ZIP_FILE}"
    echo "Deployment succeeded!"
    exit 0
  elif [ "${STATUS}" = "FAILED" ] || [ "${STATUS}" = "CANCELLED" ]; then
    echo "Deployment ended with status: ${STATUS}" >&2
    exit 1
  fi
  sleep 3
done

echo "Timed out waiting for Amplify deployment job ${JOB_ID}" >&2
exit 1
