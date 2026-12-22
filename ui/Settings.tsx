/** Access to private repositories: sign-in, a one-time token, or tokens set on the server. */
import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { api, setAccessToken } from "./api";
import { AzureConnection, GitHubConnection } from "./Connections";

type Config = { providers: Record<string, boolean>; auth_enabled: boolean };

const PROVIDERS = [
  ["github", "GitHub", "GITHUB_TOKEN"],
  ["gitlab", "GitLab", "GITLAB_TOKEN"],
  ["azure", "Azure DevOps", "AZURE_DEVOPS_TOKEN"],
  ["bitbucket", "Bitbucket", "BITBUCKET_TOKEN"],
];

export function Settings({
  token,
  onToken,
  onClose,
  onUnlocked,
}: {
  token: string;
  onToken: (token: string) => void;
  onClose: () => void;
  onUnlocked: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [locked, setLocked] = useState(false);
  const [key, setKey] = useState("");
  const [error, setError] = useState("");
  const read = () =>
    api<Config>("/api/config")
      .then((c) => {
        setConfig(c);
        setLocked(false);
        return true;
      })
      .catch(() => {
        setLocked(true);
        return false;
      });
  useEffect(() => {
    dialog.current!.showModal();
    read();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label="Settings"
      onClose={onClose}
      onClick={(e) => e.target === dialog.current && dialog.current.close()}
    >
      <header>
        <h2>Private repositories</h2>
        <button
          className="icon-button"
          aria-label="Close settings"
          onClick={() => dialog.current!.close()}
        >
          <X size={18} />
        </button>
      </header>
      <p>Public pull requests need no setup.</p>
      {locked ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setAccessToken(key);
            setKey("");
            if (await read()) {
              setError("");
              onUnlocked();
            } else setError("The server did not accept this token.");
          }}
        >
          <label>
            Access token for this server
            <input
              type="password"
              autoComplete="off"
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
          <button className="button primary">Unlock</button>
          {error && <p role="alert">{error}</p>}
        </form>
      ) : (
        <>
          <label>
            Provider token for the next pull request you open
            <input
              type="password"
              autoComplete="off"
              value={token}
              onChange={(e) => onToken(e.target.value)}
              placeholder="Read access is enough. It is used once and not saved."
            />
          </label>
          <GitHubConnection />
          <AzureConnection />
          <h3>Tokens on the server</h3>
          <ul className="providers">
            {PROVIDERS.map(([id, name, env]) => (
              <li key={id}>
                <span>{name}</span>
                <code>{env}</code>
                <span>{config?.providers[id] ? "Set" : "Not set"}</span>
              </li>
            ))}
          </ul>
          <p>
            For agents: the MCP address is <code>{location.origin}/mcp/</code>{" "}
            and the REST API is described in{" "}
            <a href="/docs" target="_blank" rel="noreferrer">
              the API docs
            </a>
            .
          </p>
        </>
      )}
    </dialog>
  );
}
