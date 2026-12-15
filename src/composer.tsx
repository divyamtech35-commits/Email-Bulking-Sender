import { useState, useRef, useEffect } from "react";
import DOMPurify from "dompurify";
import {
  Bold,
  Italic,
  Underline,
  AlignLeft,
  AlignCenter,
  AlignRight,
  List,
  ListOrdered,
  Link,
  Image,
  Table,
  Paperclip,
  X,
  Eye,
  Send,
  Save,
  CalendarClock,
  FileText,
} from "lucide-react";
import { blankDraft } from "./types";
import { useWorkspace, type Edit } from "./context";
import { Button, Modal } from "./ui";
import { upload, viewFile } from "./api";
export function Composer({ initial }: { initial?: Edit }) {
  let { w, run, notify, go, busy } = useWorkspace(),
    [d, set] = useState<Edit>(initial || structuredClone(blankDraft)),
    [dlg, dialog] = useState(""),
    [test, testTo] = useState(""),
    [time, when] = useState(""),
    [small, mobile] = useState(false),
    [ri, idx] = useState(0),
    [progress, up] = useState<number | null>(null),
    [url, link] = useState(""),
    [lock, locking] = useState(false);
  let editor = useRef<HTMLDivElement>(null),
    range = useRef<Range | null>(null),
    input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editor.current)
      editor.current.innerHTML = DOMPurify.sanitize(initial?.html || "");
  }, [initial]);
  const stableId = useRef(initial?.id || crypto.randomUUID());
  const field = <K extends keyof Edit>(k: K, v: Edit[K]) =>
    set((prev) => ({ ...prev, [k]: v }));
  const sync = () => field("html", editor.current?.innerHTML || "");
  const cmd = (k: string, v?: string) => {
    editor.current?.focus();
    document.execCommand(k, false, v);
    sync();
  };
  const selected = w.recipients.filter((r) => d.recipientIds.includes(r.id)),
    r = selected[ri] || w.recipients[0],
    fields: Record<string, string> = {
      ...r?.fields,
      email: r?.email || "",
      name: r?.name || "",
      phone: r?.phone || "",
    };
  const keys = Array.from(
      new Set(
        Array.from(
          (d.subject + d.html).matchAll(/{{\s*([\w .-]+?)\s*}}/g),
          (m) => m[1],
        ),
      ),
    ),
    missing = keys.filter((k) => !fields[k]);
  const safe = (v: string) =>
    v.replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c]!,
    );
  const personalized = (v: string, html = false) =>
    v.replace(/{{\s*([\w .-]+?)\s*}}/g, (_, k) =>
      html ? safe(fields[k] || "") : fields[k] || "",
    );
  async function save(op: string) {
    if (lock || busy) return;
    locking(true);
    try {
      if (!d.name.trim()) throw Error("Enter a campaign name.");
      let payload = {
        ...d,
        id: stableId.current,
        html: DOMPurify.sanitize(d.html),
      };
      if (op === "start" || op === "schedule") {
        if (
          !w.sender ||
          !selected.length ||
          !d.subject.trim() ||
          !d.html.trim()
        )
          throw Error(
            "Connect Gmail and add recipients, a subject, and a message.",
          );
        if (op === "schedule" && !(Date.parse(time) > Date.now()))
          throw Error("Choose a future date and time.");
        let { id } = await run("save", payload);
        field("id", id);
        await run("start", {
          id,
          scheduled: op === "schedule" ? new Date(time).toISOString() : null,
        });
        go("All Campaigns");
      } else {
        let result = await run(op, { ...payload, testEmail: test });
        if (op === "save") field("id", result.id);
        notify(
          op === "test"
            ? "Test email status: " + result.status
            : op === "template"
              ? "Template saved."
              : "Draft saved.",
        );
      }
      dialog("");
    } catch (e) {
      notify((e as Error).message);
    } finally {
      locking(false);
    }
  }
  async function attach(list: FileList | null) {
    if (!list) return;
    let items = [...d.attachments];
    try {
      for (let file of Array.from(list)) {
        if (
          !/\.(pdf|docx|xlsx|jpe?g|png)$/i.test(file.name) ||
          file.size > 5 * 1024 ** 2 ||
          items.length >= 10 ||
          items.reduce((a, b) => a + b.size, 0) + file.size > 15 * 1024 ** 2
        )
          throw Error(
            "Use up to 10 permitted files, 5 MB each and 15 MB total.",
          );
        up(0);
        let id = await upload(file, "attachments", up);
        items.push({ id, name: file.name, size: file.size });
        field("attachments", [...items]);
      }
    } catch (e) {
      notify((e as Error).message);
    } finally {
      up(null);
    }
  }
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{d.id ? "Edit draft" : "Create campaign"}</h1>
          <p>Compose a personalized message for your audience.</p>
        </div>
        <Button onClick={() => dialog("Preview")}>
          <Eye size={16} />
          Preview
        </Button>
      </div>
      <section className="card form">
        <h2>Campaign details</h2>
        <label>
          Campaign name
          <input
            value={d.name}
            maxLength={160}
            onChange={(e) => field("name", e.target.value)}
            placeholder="e.g. December client update"
          />
        </label>
        <div className="formgrid">
          <label>
            Sender name
            <input
              value={d.senderName}
              onChange={(e) => field("senderName", e.target.value)}
            />
          </label>
          <label>
            Connected sender
            <input value={w.sender || "Connect Gmail in Settings"} readOnly />
          </label>
          <label>
            Reply-to email
            <input
              type="email"
              value={d.replyTo}
              onChange={(e) => field("replyTo", e.target.value)}
            />
          </label>
          <label>
            Recipients
            <Button
              aria-label="Select recipients"
              onClick={() => dialog("Select recipients")}
            >
              {selected.length} selected
            </Button>
          </label>
        </div>
      </section>
      <section className="card form">
        <h2>Message</h2>
        <label>
          Subject
          <input
            value={d.subject}
            onChange={(e) => field("subject", e.target.value)}
            placeholder="Email subject"
          />
        </label>
        <div className="editor">
          <div className="toolbar">
            {(
              [
                [Bold, "bold"],
                [Italic, "italic"],
                [Underline, "underline"],
                [AlignLeft, "justifyLeft"],
                [AlignCenter, "justifyCenter"],
                [AlignRight, "justifyRight"],
                [List, "insertUnorderedList"],
                [ListOrdered, "insertOrderedList"],
                [Link, "Link"],
                [Image, "Image"],
                [Table, "Table"],
              ] as const
            ).map(([I, k]) => (
              <button
                key={k}
                aria-label={k}
                title={k}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (k === "Link" || k === "Image") {
                    let sel = window.getSelection();
                    range.current = sel?.rangeCount
                      ? sel.getRangeAt(0).cloneRange()
                      : null;
                    link("");
                    dialog(k);
                  } else if (k === "Table")
                    cmd(
                      "insertHTML",
                      '<table border="1"><tbody><tr><td>Column 1</td><td>Column 2</td></tr><tr><td>Value</td><td>Value</td></tr></tbody></table><p><br></p>',
                    );
                  else cmd(k);
                }}
              >
                <I size={15} />
              </button>
            ))}
            <select
              aria-label="Font size"
              onChange={(e) => cmd("fontSize", e.target.value)}
              defaultValue="3"
            >
              {["1", "2", "3", "4", "5", "6", "7"].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </div>
          <div
            ref={editor}
            role="textbox"
            aria-label="Email content"
            aria-multiline="true"
            className="editbody"
            contentEditable
            suppressContentEditableWarning
            onInput={sync}
            onPaste={(e) => {
              e.preventDefault();
              cmd("insertText", e.clipboardData.getData("text/plain"));
            }}
            onDrop={(e) => e.preventDefault()}
            data-placeholder="Write your message…"
          />
        </div>
        <div className="row between">
          <select
            aria-label="Insert personalization"
            value=""
            onChange={(e) => cmd("insertText", "{{" + e.target.value + "}}")}
          >
            <option value="">Insert personalization</option>
            {Array.from(
              new Set([
                "name",
                "email",
                "company",
                "phone",
                ...w.recipients.flatMap((r) => Object.keys(r.fields)),
              ]),
            ).map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <small>{editor.current?.textContent?.length || 0} characters</small>
        </div>
        {missing.length > 0 && (
          <small>Missing preview fields · {missing.join(", ")}</small>
        )}
        <div className="row wrap">
          <input
            ref={input}
            hidden
            type="file"
            multiple
            accept=".pdf,.docx,.xlsx,.jpg,.jpeg,.png"
            onChange={(e) => attach(e.target.files)}
          />
          <Button
            disabled={progress !== null}
            onClick={() => input.current?.click()}
          >
            <Paperclip size={15} />
            {progress === null ? "Attach files" : progress + "%"}
          </Button>
          <small>5 MB per file · 15 MB total</small>
        </div>
        {d.attachments.map((a) => (
          <div className="listrow" key={a.id}>
            <button
              className="textbtn"
              onClick={async () =>
                window.open(await viewFile(a.id), "_blank", "noopener")
              }
            >
              {a.name}
            </button>
            <button
              aria-label={"Remove " + a.name}
              onClick={() =>
                field(
                  "attachments",
                  d.attachments.filter((x) => x.id !== a.id),
                )
              }
            >
              <X size={15} />
            </button>
          </div>
        ))}
      </section>
      <div className="row wrap end">
        <Button disabled={lock} onClick={() => save("template")}>
          <FileText size={15} />
          Save as template
        </Button>
        <Button disabled={lock} onClick={() => save("save")}>
          <Save size={15} />
          Save draft
        </Button>
        <Button onClick={() => dialog("Test email")}>Send test</Button>
        <Button onClick={() => dialog("Schedule campaign")}>
          <CalendarClock size={15} />
          Schedule
        </Button>
        <Button variant="primary" onClick={() => dialog("Start campaign")}>
          <Send size={15} />
          Start campaign
        </Button>
      </div>
      {dlg && (
        <Modal title={dlg} close={() => dialog("")}>
          {dlg === "Select recipients" ? (
            <>
              <label className="check">
                <input
                  type="checkbox"
                  checked={
                    !!w.recipients.length &&
                    selected.length === Math.min(90, w.recipients.length)
                  }
                  onChange={(e) =>
                    field(
                      "recipientIds",
                      e.target.checked
                        ? w.recipients.slice(0, 90).map((r) => r.id)
                        : [],
                    )
                  }
                />
                Select up to 90 recipients
              </label>
              {w.recipients.map((r) => (
                <label className="check" key={r.id}>
                  <input
                    type="checkbox"
                    checked={d.recipientIds.includes(r.id)}
                    onChange={(e) =>
                      field(
                        "recipientIds",
                        e.target.checked
                          ? [...new Set([...d.recipientIds, r.id])].slice(0, 90)
                          : d.recipientIds.filter((id) => id !== r.id),
                      )
                    }
                  />
                  {r.email}
                </label>
              ))}
              {!w.recipients.length && (
                <p>Import a recipient file to select your audience.</p>
              )}
              <Button onClick={() => dialog("")}>Done</Button>
            </>
          ) : dlg === "Preview" ? (
            <>
              <div className="row wrap">
                <Button onClick={() => mobile(!small)}>
                  {small ? "Mobile" : "Desktop"} preview
                </Button>
                <select
                  aria-label="Preview recipient"
                  value={ri}
                  onChange={(e) => idx(+e.target.value)}
                >
                  {(selected.length ? selected : w.recipients.slice(0, 1)).map(
                    (r, i) => (
                      <option key={r.id} value={i}>
                        {r.email}
                      </option>
                    ),
                  )}
                </select>
              </div>
              <article className={"preview " + (small ? "narrow" : "")}>
                <h3>{personalized(d.subject) || "Untitled email"}</h3>
                <div
                  dangerouslySetInnerHTML={{
                    __html: DOMPurify.sanitize(personalized(d.html, true)),
                  }}
                />
              </article>
            </>
          ) : dlg === "Link" || dlg === "Image" ? (
            <form
              className="form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!/^https:\/\//i.test(url)) {
                  notify("Use an HTTPS URL.");
                  return;
                }
                dialog("");
                setTimeout(() => {
                  editor.current?.focus();
                  let sel = window.getSelection();
                  if (
                    range.current &&
                    editor.current?.contains(
                      range.current.commonAncestorContainer,
                    )
                  ) {
                    sel?.removeAllRanges();
                    sel?.addRange(range.current);
                  }
                  cmd(dlg === "Image" ? "insertImage" : "createLink", url);
                }, 0);
              }}
            >
              <label>
                HTTPS URL
                <input
                  type="url"
                  required
                  value={url}
                  onChange={(e) => link(e.target.value)}
                />
              </label>
              <Button>Insert</Button>
            </form>
          ) : (
            <form
              className="form"
              onSubmit={(e) => {
                e.preventDefault();
                save(
                  dlg === "Test email"
                    ? "test"
                    : dlg === "Schedule campaign"
                      ? "schedule"
                      : "start",
                );
              }}
            >
              {dlg === "Test email" ? (
                <label>
                  Test recipient
                  <input
                    type="email"
                    required
                    value={test}
                    onChange={(e) => testTo(e.target.value)}
                  />
                </label>
              ) : (
                <p>
                  Queue individual messages for {selected.length} recipients
                  using the current content and attachments.
                </p>
              )}
              {dlg === "Schedule campaign" && (
                <label>
                  Send after (your local time)
                  <input
                    type="datetime-local"
                    required
                    value={time}
                    onChange={(e) => when(e.target.value)}
                  />
                </label>
              )}
              <Button variant="primary" disabled={lock || busy}>
                Confirm{" "}
                {dlg === "Test email"
                  ? "test"
                  : dlg === "Schedule campaign"
                    ? "schedule"
                    : "start"}
              </Button>
            </form>
          )}
        </Modal>
      )}
    </>
  );
}
