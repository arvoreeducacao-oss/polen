#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."
cluster="${KIND_CLUSTER:-polen}"
rendered="$(mktemp -d)"

for version in v1 v2 v3; do
  docker build --quiet --file deploy/kind/handover.Dockerfile --build-arg "VERSION=$version" --tag "polen-check:$version" .
done
kind load docker-image polen-check:v1 polen-check:v2 polen-check:v3 --name "$cluster"

kubectl create namespace polen
helm template polen deploy/helm/polen --namespace polen \
  --values deploy/helm/polen/values.example.yaml \
  --set images.computer.repository=polen-check --set images.computer.tag=v1 \
  --set images.workbench.repository=polen-check --set images.workbench.tag=v1 \
  --set images.pullSecrets=null \
  --set drive.enabled=false --set org.enabled=false \
  --set computers.homeSize=1Gi --set computers.workSize=1Gi \
  --set computers.handover.enabled=true \
  --show-only templates/computer-template.yaml \
  --show-only templates/rbac.yaml \
  --show-only templates/serviceaccount.yaml >"$rendered/chart.yaml"
kubectl apply --namespace polen --filename "$rendered/chart.yaml"
kubectl apply --namespace polen --filename deploy/kind/handover-check.yaml

for _ in $(seq 1 120); do
  phase="$(kubectl get pod handover-check --namespace polen --output 'jsonpath={.status.phase}')"
  case "$phase" in Succeeded | Failed) break ;; esac
  sleep 2
done
kubectl logs handover-check --namespace polen
if [ "$phase" != "Succeeded" ]; then
  kubectl get pods,services,statefulsets,events --namespace polen
  kubectl describe pods --namespace polen
  kubectl logs --namespace polen --selector app.kubernetes.io/name=polen-computer --all-containers --prefix --tail 100
  exit 1
fi
