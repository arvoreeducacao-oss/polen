{{- define "polen.name" -}}
{{- printf "%s-gateway" .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "polen.labels" -}}
app.kubernetes.io/part-of: {{ $.Release.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version }}
{{- end -}}

{{- define "polen.gatewaySelector" -}}
app.kubernetes.io/name: {{ $.Release.Name }}-gateway
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "polen.driveName" -}}
{{- printf "%s-drive" .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "polen.driveSelector" -}}
app.kubernetes.io/name: {{ $.Release.Name }}-drive
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "polen.renderName" -}}
{{- printf "%s-render" .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "polen.renderSelector" -}}
app.kubernetes.io/name: {{ $.Release.Name }}-render
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "polen.roomsName" -}}
{{- printf "%s-rooms" .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "polen.roomsSelector" -}}
app.kubernetes.io/name: {{ $.Release.Name }}-rooms
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "polen.roomsEnabled" -}}
{{- if and .Values.drive.enabled .Values.rooms.enabled }}true{{- end -}}
{{- end -}}

{{- define "polen.renderEnabled" -}}
{{- if and .Values.drive.enabled .Values.render.enabled }}true{{- end -}}
{{- end -}}

{{- define "polen.driveSecret" -}}
{{- default .Values.gateway.existingSecret .Values.drive.existingSecret -}}
{{- end -}}

{{- define "polen.orgName" -}}
{{- printf "%s-org" .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "polen.orgSelector" -}}
app.kubernetes.io/name: {{ $.Release.Name }}-org
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "polen.orgSecret" -}}
{{- default .Values.gateway.existingSecret .Values.org.existingSecret -}}
{{- end -}}

{{- define "polen.workloadIdentityDirectory" -}}
/var/run/polen/identity
{{- end -}}

{{- define "polen.choiceKey" -}}
{{- if not (regexMatch "^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$" .key) -}}
{{- fail (printf "%s key %q must be lowercase letters, digits and dashes, up to 63" .field .key) -}}
{{- end -}}
{{- end -}}

{{- define "polen.computerOptions" -}}
{{- $images := dict -}}
{{- range $key, $repository := .Values.computers.agentImages -}}
{{- include "polen.choiceKey" (dict "field" "computers.agentImages" "key" $key) -}}
{{- if not (regexMatch "^[A-Za-z0-9][A-Za-z0-9._/:-]*$" $repository) -}}
{{- fail (printf "computers.agentImages.%s must be an image repository" $key) -}}
{{- end -}}
{{- if regexMatch ":[^/]*$" $repository -}}
{{- fail (printf "computers.agentImages.%s must be a repository without a tag: the tag is always images.workbench.tag" $key) -}}
{{- end -}}
{{- $_ := set $images $key (printf "%s:%s" $repository (required "images.workbench.tag is required" $.Values.images.workbench.tag)) -}}
{{- end -}}
{{- $profiles := list -}}
{{- range $name, $rules := .Values.computers.networkProfiles -}}
{{- include "polen.choiceKey" (dict "field" "computers.networkProfiles" "key" $name) -}}
{{- $profiles = append $profiles $name -}}
{{- end -}}
{{- dict "agentImages" $images "networkProfiles" $profiles "maxDiskGi" (int .Values.computers.agentMaxDiskGi) | toJson -}}
{{- end -}}

{{- define "polen.computersNamespace" -}}
{{- default .Release.Namespace .Values.computers.namespace -}}
{{- end -}}

{{- define "polen.image" -}}
{{- $image := index .root.Values.images .name -}}
{{- $repository := required (printf "images.%s.repository is required" .name) $image.repository -}}
{{- $tag := required (printf "images.%s.tag is required" .name) $image.tag -}}
{{- printf "%s:%s" $repository $tag -}}
{{- end -}}

{{- define "polen.podSecurityContext" -}}
runAsNonRoot: true
runAsUser: 1000
runAsGroup: 1000
fsGroup: 1000
seccompProfile:
  type: RuntimeDefault
{{- end -}}

{{- define "polen.containerSecurityContext" -}}
allowPrivilegeEscalation: false
readOnlyRootFilesystem: true
capabilities:
  drop: ["ALL"]
{{- end -}}

{{- define "polen.workbenchSecurityContext" -}}
runAsNonRoot: false
runAsUser: 0
runAsGroup: 0
allowPrivilegeEscalation: false
readOnlyRootFilesystem: true
capabilities:
  drop: ["ALL"]
  add: ["CHOWN", "DAC_OVERRIDE", "FOWNER", "KILL", "SETGID", "SETUID"]
{{- end -}}

{{- define "polen.internalHosts" -}}
{{- $entries := list -}}
{{- range .Values.computers.internalHosts -}}
{{- $host := required "computers.internalHosts[].host is required" .host -}}
{{- $service := required "computers.internalHosts[].service is required" .service -}}
{{- $namespace := required "computers.internalHosts[].namespace is required" .namespace -}}
{{- $port := required "computers.internalHosts[].port is required" .port -}}
{{- $entries = append $entries (printf "%s=http://%s.%s.svc:%v" $host $service $namespace $port) -}}
{{- end -}}
{{- join "," $entries -}}
{{- end -}}
