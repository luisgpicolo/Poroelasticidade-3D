{{/*
Expand the name of the chart.
*/}}
{{- define "poroelasticidade-3d.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Create a default fully qualified app name.
*/}}
{{- define "poroelasticidade-3d.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{/*
Create chart name and version as used by the chart label.
*/}}
{{- define "poroelasticidade-3d.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Common labels
*/}}
{{- define "poroelasticidade-3d.labels" -}}
helm.sh/chart: {{ include "poroelasticidade-3d.chart" . }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: {{ include "poroelasticidade-3d.name" . }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{ include "poroelasticidade-3d.selectorLabels" . }}
{{- end }}

{{/*
Selector labels
*/}}
{{- define "poroelasticidade-3d.selectorLabels" -}}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{/*
Component labels - accepts a dict with "context" (.) and "component"
*/}}
{{- define "poroelasticidade-3d.componentLabels" -}}
{{ include "poroelasticidade-3d.labels" .context }}
app.kubernetes.io/name: {{ .component }}
app.kubernetes.io/component: {{ .component }}
{{- end }}

{{/*
Component selector labels - accepts a dict with "context" (.) and "component"
*/}}
{{- define "poroelasticidade-3d.componentSelectorLabels" -}}
{{ include "poroelasticidade-3d.selectorLabels" .context }}
app.kubernetes.io/name: {{ .component }}
app.kubernetes.io/component: {{ .component }}
{{- end }}

{{/*
Create the name of the service account to use
*/}}
{{- define "poroelasticidade-3d.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "poroelasticidade-3d.fullname" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{/*
Return the proper image name
*/}}
{{- define "poroelasticidade-3d.image" -}}
{{- $registry := .registry | default "" -}}
{{- $repository := .repository -}}
{{- $tag := .tag | default "latest" -}}
{{- if $registry -}}
{{- printf "%s/%s:%s" $registry $repository $tag -}}
{{- else -}}
{{- printf "%s:%s" $repository $tag -}}
{{- end -}}
{{- end }}
