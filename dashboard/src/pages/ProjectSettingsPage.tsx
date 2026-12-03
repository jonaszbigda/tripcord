import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { DownloadIcon, TrashIcon } from "../components/icons";
import { Button, Card, CardTitle, ErrorText, TextField, TypeToConfirm } from "../components/ui";
import { queryKeys, useOrgRole, useProjects } from "../queries";
import type { Project } from "../types";

export function ProjectSettingsPage() {
  const { orgId = "", projectId = "" } = useParams();
  const project = useProjects(orgId).data?.find((p) => p.id === projectId); // ProjectLayout handles "not found"
  const role = useOrgRole(orgId);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const remove = useMutation({
    mutationFn: () => api("DELETE", `/api/orgs/${orgId}/projects/${projectId}`),
    onSuccess: async () => {
      await queryClient.cancelQueries({ queryKey: queryKeys.projects(orgId) });
      queryClient.setQueryData<Project[]>(queryKeys.projects(orgId), (old) => old?.filter((p) => p.id !== projectId));
      navigate(`/orgs/${orgId}/projects`, { replace: true });
    },
  });

  if (!project) {
    return null;
  }

  return (
    <div className="space-y-6">
      <Card className="space-y-3">
        <CardTitle icon={<DownloadIcon />}>Export</CardTitle>
        <p className="text-sm text-muted">
          Download every timeline of this project as NDJSON: one JSON object per line, oldest first.
        </p>
        <a
          href={`/api/orgs/${orgId}/projects/${projectId}/export`}
          download
          className="inline-flex items-center gap-2 rounded-lg border border-border bg-raised px-3.5 py-2 text-sm font-medium hover:border-muted/50"
        >
          <DownloadIcon />
          Export timelines
        </a>
      </Card>
      <AnalyticsSettingsCard orgId={orgId} project={project} />
      <Card className="space-y-3">
        <CardTitle className="text-danger" icon={<TrashIcon />}>
          Delete project
        </CardTitle>
        {role === "owner" ? (
          <>
            <p className="text-sm text-muted">
              Deletes the project, its API keys and all its timelines. Apps still sending with its keys get 401. This
              can't be undone.
            </p>
            <TypeToConfirm
              label={`Type "${project.name}" to confirm`}
              expected={project.name}
              buttonLabel="Delete project"
              pending={remove.isPending}
              onConfirm={() => remove.mutate()}
            />
            <ErrorText error={remove.error} />
          </>
        ) : (
          <p className="text-sm text-muted">Only owners can delete a project.</p>
        )}
      </Card>
    </div>
  );
}


function AnalyticsSettingsCard({ orgId, project }: { orgId: string; project: Project }) {
  const queryClient = useQueryClient();
  const [analyticsEnabled, setAnalyticsEnabled] = useState(project.analyticsEnabled ?? true);
  const [reprostepsEnabled, setReprostepsEnabled] = useState(project.reprostepsEnabled ?? true);
  const [timezone, setTimezone] = useState(project.timezone ?? "UTC");
  const [retentionDays, setRetentionDays] = useState(String(project.retentionDays ?? 90));
  const [identityMode, setIdentityMode] = useState(project.identityMode ?? "cookieless");
  const [origins, setOrigins] = useState((project.allowedOrigins ?? []).join("\n"));

  const save = useMutation({
    mutationFn: () =>
      api("PATCH", `/api/orgs/${orgId}/projects/${project.id}`, {
        analyticsEnabled,
        reprostepsEnabled,
        timezone,
        retentionDays: Number(retentionDays),
        identityMode,
        allowedOrigins: origins
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean),
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.projects(orgId) }),
  });

  return (
    <Card className="space-y-4">
      <CardTitle icon={<DownloadIcon />}>Analytics & retention</CardTitle>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={analyticsEnabled} onChange={(event) => setAnalyticsEnabled(event.target.checked)} />
          Collect analytics (pageviews, events)
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={reprostepsEnabled} onChange={(event) => setReprostepsEnabled(event.target.checked)} />
          Collect reprosteps (timelines)
        </label>
        <TextField label="Time zone (IANA)" value={timezone} onChange={setTimezone} placeholder="Europe/Warsaw" />
        <TextField
          label="Retention (days, 1–730)"
          value={retentionDays}
          onChange={setRetentionDays}
          inputMode="numeric"
        />
        <label className="block text-sm">
          <span className="mb-1.5 block font-medium text-muted">Visitor identity</span>
          <select
            className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-fg"
            value={identityMode}
            onChange={(event) => setIdentityMode(event.target.value as "cookieless" | "persistent")}
          >
            <option value="cookieless">Cookieless (daily uniques)</option>
            <option value="persistent">Persistent (needs consent)</option>
          </select>
        </label>
        <label className="block text-sm sm:col-span-2">
          <span className="mb-1.5 block font-medium text-muted">Allowed ingest origins (one per line)</span>
          <textarea
            className="min-h-20 w-full rounded-lg border border-border bg-bg px-3 py-2 font-mono text-sm text-fg outline-none focus:border-accent"
            value={origins}
            onChange={(event) => setOrigins(event.target.value)}
            placeholder="https://shop.example.com"
          />
        </label>
      </div>
      <Button onClick={() => save.mutate()} disabled={save.isPending}>
        Save settings
      </Button>
      <ErrorText error={save.error} />
    </Card>
  );
}
