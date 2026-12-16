import { useState } from "react";
import {
  Plus,
  Search,
  FileUp,
  Layers,
  Download,
  Users,
  Mail,
  FileText,
  CalendarClock,
  History,
  Settings2,
  Link,
  Unlink,
  ChevronRight,
} from "lucide-react";
import { useWorkspace } from "./context";
import { inactiveCampaignStatuses, type Page, type Recipient } from "./types";
import { Button, Empty, Badge, Modal, IconBox } from "./ui";
import { ActivityChart, ReportSummary, Quota } from "./dashboard";
import { downloadCsv, preview } from "./api";
export function Records({ page }: { page: Page }) {
  let { w, compose, go, run, notify, busy } = useWorkspace(),
    [q, search] = useState(""),
    [status, filter] = useState("All statuses"),
    [archive, archives] = useState(false),
    [detail, open] = useState(""),
    [action, confirm] = useState(""),
    [addingRecipient, setAddingRecipient] = useState(false),
    [editingRecipient, setEditingRecipient] = useState<Recipient | null>(null),
    [deletingRecipient, setDeletingRecipient] = useState<Recipient | null>(null),
    [recipientEmail, setRecipientEmail] = useState(""),
    [recipientError, setRecipientError] = useState("");
  const changedAddress = recipientEmail.trim().toLowerCase() !== editingRecipient?.email;
  let campaigns = page === "All Campaigns" || page === "Scheduled Emails",
    templates = page === "Email Templates",
    history = page === "Email History",
    recips = page === "Recipients";
  let list = campaigns
    ? w.campaigns.filter(
        (c) =>
          !!c.archived === archive &&
          (page !== "Scheduled Emails" || c.status === "Scheduled"),
      )
    : templates
      ? w.templates
      : history
        ? w.jobs
        : w.recipients;
  let items = list.filter(
    (r) =>
      JSON.stringify(r).toLowerCase().includes(q.toLowerCase()) &&
      (status === "All statuses" || ("status" in r && r.status === status)),
  );
  let c = w.campaigns.find((c) => c.id === detail),
    ico = campaigns
      ? page === "Scheduled Emails"
        ? CalendarClock
        : Layers
      : templates
        ? FileText
        : history
          ? History
          : Users;
  let desc = campaigns
    ? "Review campaign progress and manage your sends."
    : templates
      ? "Reusable messages for your campaigns."
      : history
        ? "Completed records are kept for 45 days. Unresolved deliveries stay visible."
        : "Manage the audience for your campaigns.";
  async function doAction() {
    try {
      await run(action === "delete" ? "delete-campaign" : action, { id: detail });
      notify(action === "delete" ? "Campaign deleted." : "Workspace updated.");
      confirm("");
      open("");
    } catch (e) {
      notify((e as Error).message);
    }
  }
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{page}</h1>
          <p>{desc}</p>
        </div>
        {recips ? (
          <div className="row wrap">
            <Button onClick={() => go("Import Excel")}>
              <FileUp size={16} /> Import recipients
            </Button>
            <Button variant="primary" onClick={() => {
              setRecipientError("");
              setRecipientEmail("");
              setAddingRecipient(true);
            }}>
              <Plus size={16} /> Add recipient
            </Button>
          </div>
        ) : !history && (
          <Button
            variant="primary"
            onClick={() => compose()}
          >
            <Plus size={16} /> {templates ? "Compose template" : "Create campaign"}
          </Button>
        )}
      </div>
      <section className="card">
        <div className="row between wrap">
          <label className="search">
            <Search size={16} />
            <input
              aria-label={"Search " + page}
              placeholder={
                "Search " +
                (recips ? "recipients" : campaigns ? "campaigns" : "records") +
                "…"
              }
              value={q}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          {campaigns && (
            <label className="check">
              <input
                type="checkbox"
                checked={archive}
                onChange={(e) => archives(e.target.checked)}
              />
              Archived
            </label>
          )}
          {(campaigns || history) && (
            <select
              aria-label="Status filter"
              value={status}
              onChange={(e) => filter(e.target.value)}
            >
              <option>All statuses</option>
              {[
                ...new Set(list.map((r) => ("status" in r ? r.status : ""))),
              ].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          )}
        </div>
        {items.length ? (
          <div className="tablewrap">
            <table>
              <thead>
                <tr>
                  {(recips
                    ? ["Name", "Email", "Phone", "Actions"]
                    : history
                      ? ["Recipient", "Status", "Attempts", "Detail"]
                      : ["Name", templates ? "Subject" : "Status", "Action"]
                  ).map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items.map((r) => (
                  <tr key={r.id}>
                    {"recipientIds" in r ? (
                      <>
                        <td>{r.name}</td>
                        <td>
                          {templates ? r.subject : <Badge>{r.status}</Badge>}
                        </td>
                        <td><div className="row wrap">
                          <button
                            className="textbtn"
                            onClick={() =>
                              templates
                                ? compose({ ...r, id: undefined })
                                : open(r.id)
                            }
                          >
                            {templates ? "Use template" : "View campaign"}
                            <ChevronRight size={14} />
                          </button>
                          {page === "All Campaigns" && inactiveCampaignStatuses.includes(r.status) && (
                            <Button variant="ghost" aria-label={`Delete campaign ${r.name}`} onClick={() => {
                              open(r.id);
                              confirm("delete");
                            }}>Delete</Button>
                          )}
                        </div></td>
                      </>
                    ) : "attemptCount" in r ? (
                      <>
                        <td>{r.email}</td>
                        <td>
                          <Badge>{r.status}</Badge>
                        </td>
                        <td>{r.attemptCount}</td>
                        <td>{r.errorMessage || "—"}</td>
                      </>
                    ) : (
                      <>
                        <td>{r.name || "—"}</td>
                        <td>{r.email}</td>
                        <td>{r.phone || "—"}</td>
                        <td>
                          <div className="row wrap">
                            <Button variant="ghost" aria-label={`Edit ${r.email}`} onClick={() => {
                              setRecipientError("");
                              setRecipientEmail(r.email);
                              setEditingRecipient(r);
                            }}>Edit</Button>
                            <Button variant="ghost" aria-label={`Delete ${r.email}`} onClick={() => {
                              setRecipientError("");
                              setDeletingRecipient(r);
                            }}>Delete</Button>
                          </div>
                        </td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            icon={ico}
            title={
              q
                ? "No matching records"
                : "No " +
                  (campaigns
                    ? page === "Scheduled Emails"
                      ? "scheduled campaigns"
                      : "campaigns"
                    : templates
                      ? "templates"
                      : history
                        ? "email history"
                        : "recipients") +
                  " yet"
            }
            description={
              q
                ? "Try another search."
                : recips
                  ? "Add a recipient or import an Excel or CSV file."
                  : undefined
            }
          />
        )}
      </section>
      {recips && (addingRecipient || editingRecipient) && (
        <Modal title={editingRecipient ? "Edit recipient" : "Add recipient"} close={() => {
          setAddingRecipient(false);
          setEditingRecipient(null);
        }}>
          <form className="form" onSubmit={async (event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            setRecipientError("");
            try {
              await run(editingRecipient ? "edit-recipient" : "add-recipient", {
                id: editingRecipient?.id,
                email: fields.get("email"),
                name: fields.get("name"),
                phone: fields.get("phone"),
                basis: fields.has("basis"),
              });
              search("");
              setAddingRecipient(false);
              setEditingRecipient(null);
              notify(editingRecipient ? "Recipient updated." : "Recipient added.");
            } catch (error) {
              setRecipientError((error as Error).message);
            }
          }}>
            <label>Email address<input name="email" type="email" required autoFocus value={recipientEmail} onChange={event => setRecipientEmail(event.target.value)} /></label>
            <label>Name (optional)<input name="name" maxLength={120} defaultValue={editingRecipient?.name} /></label>
            <label>Phone (optional)<input name="phone" type="tel" maxLength={40} defaultValue={editingRecipient?.phone} /></label>
            {changedAddress && <label className="check">
              <input name="basis" type="checkbox" required />
              I confirm this recipient has an appropriate basis for receiving emails.
            </label>}
            {recipientError && <p role="alert">{recipientError}</p>}
            <Button type="submit" disabled={busy} variant="primary">
              {busy ? "Saving..." : editingRecipient ? "Save changes" : "Add recipient"}
            </Button>
          </form>
        </Modal>
      )}
      {recips && deletingRecipient && (
        <Modal title="Delete recipient?" close={() => setDeletingRecipient(null)}>
          <p>Remove <strong>{deletingRecipient.email}</strong> from Recipients, drafts, and templates? Already queued emails still use the address saved when the campaign was queued.</p>
          {recipientError && <p role="alert">{recipientError}</p>}
          <div className="row">
            <Button disabled={busy} onClick={() => setDeletingRecipient(null)}>Cancel</Button>
            <Button variant="primary" disabled={busy} onClick={async () => {
              setRecipientError("");
              try {
                await run("delete-recipient", { id: deletingRecipient.id });
                setDeletingRecipient(null);
                notify("Recipient deleted.");
              } catch (error) {
                setRecipientError((error as Error).message);
              }
            }}>{busy ? "Deleting..." : "Delete recipient"}</Button>
          </div>
        </Modal>
      )}
      {c && !action && (
        <Modal title={c.name} close={() => open("")}>
          <Badge>{c.status}</Badge>
          <p>{c.subject || "No subject"}</p>
          <small>
            {
              w.jobs.filter((j) => j.campaignId === c.id && j.status === "Sent")
                .length + (c.historyTotals?.Sent || 0)
            }{" "}
            sent / {c.recipientIds.length} recipients
          </small>
          <div className="row wrap">
            {c.status === "Draft" && (
              <Button onClick={() => compose(c)}>Edit draft</Button>
            )}
            {[
              "duplicate",
              ...(["Queued", "Sending", "Scheduled"].includes(c.status)
                ? ["pause"]
                : []),
              ...(c.status === "Paused" ? ["resume"] : []),
              ...(["Queued", "Sending", "Scheduled", "Paused"].includes(
                c.status,
              )
                ? ["cancel"]
                : []),
              ...(inactiveCampaignStatuses.includes(c.status) && !c.archived
                ? ["archive"]
                : []),
              ...(page === "All Campaigns" && inactiveCampaignStatuses.includes(c.status)
                ? ["delete"]
                : []),
            ].map((a) => (
              <Button key={a} onClick={() => confirm(a)}>
                {a[0].toUpperCase() + a.slice(1)}
              </Button>
            ))}
          </div>
          {w.jobs
            .filter((j) => j.campaignId === c.id)
            .map((j) => (
              <div className="listrow" key={j.id}>
                {j.email}
                <Badge>{j.status}</Badge>
              </div>
            ))}
        </Modal>
      )}
      {action && (
        <Modal
          title={
            action[0].toUpperCase() + action.slice(1) + " campaign"
          }
          close={() => confirm("")}
        >
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              doAction();
            }}
          >
            {action === "delete"
              ? <p>Permanently delete <strong>{c?.name}</strong>? Existing delivery records stay in Email History under the usual retention policy.</p>
              : <p>Confirm this change for {c?.name}.</p>}
            {action === "delete" && (
              <Button type="button" disabled={busy} onClick={() => confirm("")}>Cancel</Button>
            )}
            <Button disabled={busy} variant="primary">
              {action === "delete" ? "Delete campaign" : "Confirm"}
            </Button>
          </form>
        </Modal>
      )}
    </>
  );
}
export function Reports() {
  let { w } = useWorkspace();
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Reports and analytics</h1>
          <p>Track submissions, sending activity, and daily capacity.</p>
        </div>
        <Button
          onClick={() =>
            downloadCsv("mailflow-report.csv", [
              [
                "Campaign",
                "Recipient",
                "Status",
                "Attempts",
                "Sent at",
                "Error",
              ],
              ...w.jobs.map((j) => [
                w.campaigns.find((c) => c.id === j.campaignId)?.name ?? j.campaignName,
                j.email,
                j.status,
                j.attemptCount,
                j.sent,
                j.errorMessage,
              ]),
            ])
          }
        >
          <Download size={15} />
          Export report
        </Button>
      </div>
      <div className="analyticsgrid">
        <ActivityChart w={w} />
        <Quota w={w} />
      </div>
      <ReportSummary w={w} />
    </>
  );
}
export function Settings() {
  let { w, run, notify, busy } = useWorkspace(),
    [limit, setLimit] = useState(w.limit),
    [interval, setInterval] = useState(w.interval),
    [timezone, tz] = useState(w.timezone),
    [confirm, ask] = useState(false),
    [connecting, setConnecting] = useState(false);
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Settings</h1>
          <p>Manage your sending account and workspace preferences.</p>
        </div>
      </div>
      <section className="card form">
        <div className="row">
          <IconBox icon={Mail} />
          <h2>Gmail sender</h2>
        </div>
        <p>
          {w.sender ||
            "Connect a Gmail or Google Workspace account to send campaign emails."}
        </p>
        {preview && (
          <small>
            Local preview · Changes last until this page reloads. Configure
            the MailFlow server to connect a sender.
          </small>
        )}
        <Button
          type="button"
          disabled={busy || preview}
          onClick={() => w.sender ? ask(true) : setConnecting(true)}
        >
          {w.sender ? <Unlink size={15} /> : <Link size={15} />}{" "}
          {w.sender ? "Disconnect Gmail" : "Connect Gmail"}
        </Button>
      </section>
      <form
        className="card form"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await run("settings", { limit, interval, timezone });
            notify("Sending preferences saved.");
          } catch (e) {
            notify((e as Error).message);
          }
        }}
      >
        <div className="row">
          <IconBox icon={Settings2} tone="blue" />
          <h2>Sending preferences</h2>
        </div>
        <div className="formgrid">
          <label>
            Daily sending limit
            <input
              type="number"
              min={1}
              max={60}
              required
              value={limit}
              onChange={(e) => setLimit(+e.target.value)}
            />
          </label>
          <label>
            Minimum interval (seconds)
            <input
              type="number"
              min={60}
              max={86400}
              required
              value={interval}
              onChange={(e) => setInterval(+e.target.value)}
            />
          </label>
          <label>
            Sending timezone
            <input
              required
              value={timezone}
              onChange={(e) => tz(e.target.value)}
            />
          </label>
        </div>
        <Button disabled={busy} variant="primary">
          Save preferences
        </Button>
      </form>
      {connecting && (
        <Modal title="Connect Gmail SMTP" close={() => setConnecting(false)}>
          <form className="form" onSubmit={async (event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            try {
              await run("connect", {
                email: fields.get("email"),
                appPassword: fields.get("appPassword"),
              });
              setConnecting(false);
              notify("Gmail SMTP connected.");
            } catch (error) {
              notify((error as Error).message);
            }
          }}>
            <label>Gmail address<input name="email" type="email" required /></label>
            <label>Google App Password<input name="appPassword" type="password" autoComplete="new-password" required /></label>
            <p>Enable 2-Step Verification and create an <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">App Password</a> in your Google Account.</p>
            <Button variant="primary" disabled={busy}>{busy ? "Checking connection..." : "Connect"}</Button>
          </form>
        </Modal>
      )}
      {confirm && (
        <Modal title="Disconnect Gmail?" close={() => ask(false)}>
          <p>Queued emails will wait until this sender is reconnected.</p>
          <Button
            onClick={async () => {
              try {
                await run("disconnect");
                ask(false);
                notify("Gmail disconnected.");
              } catch (e) {
                notify((e as Error).message);
              }
            }}
          >
            Disconnect
          </Button>
        </Modal>
      )}
    </>
  );
}
