import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { BuildingIcon, CheckIcon, KeyIcon, SettingsIcon, TrashIcon } from "../components/icons";
import { Button, Card, CardTitle, ConfirmButton, ErrorText, PageHeader, TextField, TypeToConfirm } from "../components/ui";
import { OnceSecret } from "../components/OnceSecret";
import { queryKeys, useMe, useServiceTokens } from "../queries";
import type { CreatedServiceToken, Me, ServiceToken } from "../types";

const SERVICE_SCOPES = [
  "projects:read",
  "projects:write",
  "keys:write",
  "analytics:read",
  "reprosteps:read",
  "export:read",
  "data:delete",
] as const;

export function OrgSettingsPage() {
  const { orgId = "" } = useParams();
  const org = useMe().data!.orgs.find((o) => o.id === orgId)!; // OrgLayout checked membership
  const queryClient = useQueryClient();
  const [name, setName] = useState(org.name);

  const rename = useMutation({
    mutationFn: () => api<{ id: string; name: string }>("PATCH", `/api/orgs/${orgId}`, { name }),
    onSuccess: (renamed) => {
      queryClient.setQueryData<Me>(
        queryKeys.me,
        (me) => me && { ...me, orgs: me.orgs.map((o) => (o.id === renamed.id ? { ...o, name: renamed.name } : o)) }
      );
    },
  });

  const navigate = useNavigate();
  const remove = useMutation({
    mutationFn: () => api("DELETE", `/api/orgs/${orgId}`),
    onSuccess: async () => {
      // As when leaving an org: an in-flight /api/me must not bring the org back.
      await queryClient.cancelQueries({ queryKey: queryKeys.me });
      queryClient.setQueryData<Me>(queryKeys.me, (me) => me && { ...me, orgs: me.orgs.filter((o) => o.id !== orgId) });
      navigate("/", { replace: true });
    },
  });

  if (org.role !== "owner") {
    return <p className="text-sm text-muted">Only owners can change organization settings.</p>;
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" icon={<SettingsIcon className="size-6" />} />
      <Card>
        <form
          className="flex items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            rename.mutate();
          }}
        >
          <TextField className="flex-1" label="Organization name" value={name} onChange={setName} required maxLength={100} icon={<BuildingIcon />} />
          <Button type="submit" disabled={rename.isPending} icon={<CheckIcon />}>
            Save
          </Button>
        </form>
        <ErrorText error={rename.error} />
      </Card>
      <ServiceTokensCard orgId={orgId} />
      <Card className="space-y-3">
        <CardTitle className="text-danger" icon={<TrashIcon />}>
          Delete organization
        </CardTitle>
        <p className="text-sm text-muted">
          Deletes the organization with all its projects, API keys and timelines, and removes every member. Members
          keep their accounts. This can't be undone.
        </p>
        <TypeToConfirm
          label={`Type "${org.name}" to confirm`}
          expected={org.name}
          buttonLabel="Delete organization"
          pending={remove.isPending}
          onConfirm={() => remove.mutate()}
        />
        <ErrorText error={remove.error} />
      </Card>
    </div>
  );
}


function ServiceTokensCard({ orgId }: { orgId: string }) {
  const tokens = useServiceTokens(orgId, true);
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>(["analytics:read"]);
  const [secret, setSecret] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () => api<CreatedServiceToken>("POST", `/api/orgs/${orgId}/service-tokens`, { name, scopes }),
    onSuccess: (result) => {
      setSecret(result.token);
      setName("");
      void queryClient.invalidateQueries({ queryKey: queryKeys.serviceTokens(orgId) });
    },
  });

  const revoke = useMutation({
    mutationFn: (tokenId: string) => api("POST", `/api/orgs/${orgId}/service-tokens/${tokenId}/revoke`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.serviceTokens(orgId) }),
  });

  return (
    <Card className="space-y-4">
      <CardTitle icon={<KeyIcon />}>Service tokens</CardTitle>
      <p className="text-sm text-muted">
        Bearer tokens for the server-to-server service API. They are scoped to this organization and never use cookies.
      </p>
      {secret && <OnceSecret label="New service token" value={secret} onDismiss={() => setSecret(null)} />}
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate();
        }}
      >
        <TextField label="Token name" value={name} onChange={setName} required maxLength={100} placeholder="ezweb" />
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-muted">Scopes</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5">
            {SERVICE_SCOPES.map((scope) => (
              <label key={scope} className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  checked={scopes.includes(scope)}
                  onChange={(event) =>
                    setScopes((current) =>
                      event.target.checked ? [...current, scope] : current.filter((value) => value !== scope)
                    )
                  }
                />
                {scope}
              </label>
            ))}
          </div>
        </fieldset>
        <Button type="submit" disabled={create.isPending || name.trim() === "" || scopes.length === 0}>
          Create token
        </Button>
        <ErrorText error={create.error} />
      </form>
      <ErrorText error={tokens.error ?? revoke.error} />
      {tokens.data && tokens.data.length > 0 && (
        <table className="w-full text-[13px]">
          <thead>
            <tr className="text-left text-muted">
              <th className="py-2 font-medium">Name</th>
              <th className="font-medium">Prefix</th>
              <th className="font-medium">Scopes</th>
              <th className="font-medium">Last used</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {tokens.data.map((token: ServiceToken) => (
              <tr key={token.id} className="border-t border-border">
                <td className="py-2">{token.name}</td>
                <td className="font-mono">{token.prefix}…</td>
                <td className="text-xs text-muted">{token.scopes.join(", ")}</td>
                <td>{token.lastUsedAt ? new Date(token.lastUsedAt).toLocaleString() : "Never"}</td>
                <td className="text-right">
                  {token.revokedAt ? (
                    <span className="text-xs text-muted">Revoked</span>
                  ) : (
                    <ConfirmButton
                      label="Revoke"
                      confirmLabel="Confirm revoke"
                      disabled={revoke.isPending}
                      onConfirm={() => revoke.mutate(token.id)}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
