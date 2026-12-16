import { useState } from "react";
import {
  AreaChart,
  Area,
  Bar,
  BarChart,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import {
  Users,
  Send,
  Layers,
  CalendarClock,
  Plus,
  FileUp,
  ArrowUpRight,
  ChevronRight,
  ChartNoAxesColumnIncreasing,
  Mail,
  Activity,
  Gauge,
  CalendarDays,
  Radio,
  Check,
  Clock,
  TriangleAlert,
} from "lucide-react";
import { Button, IconBox, Empty, Badge, day } from "./ui";
import { type Workspace, type Page } from "./types";
export function ActivityChart({ w }: { w: Workspace }) {
  let [period, set] = useState("Weekly"),
    n = period === "Weekly" ? 7 : 30;
  let today = day(new Date(), w.timezone);
  let points = Array.from({ length: n }, (_, i) => {
    let d = new Date(today + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + i - n + 1);
    let date = d.toISOString().slice(0, 10);
    let list = w.jobs.filter(
      (j) => day(new Date(j.sent || j.scheduled), w.timezone) === date,
    );
    return {
      label: d.toLocaleDateString("en-US", {
        timeZone: "UTC",
        ...(n === 7
          ? { weekday: "short" }
          : { month: "short", day: "numeric" }),
      }),
      Sent: list.filter((j) => j.status === "Sent").length,
      Failed: list.filter((j) => j.status === "Failed").length,
    };
  });
  const axis = (
    <>
      <CartesianGrid
        stroke="var(--line)"
        strokeDasharray="3 5"
        vertical={false}
      />
      <XAxis
        dataKey="label"
        tickLine={false}
        axisLine={false}
        minTickGap={20}
        tick={{ fill: "var(--muted)", fontSize: 11 }}
        dy={6}
      />
      <YAxis
        width={29}
        allowDecimals={false}
        axisLine={false}
        tickLine={false}
        domain={[0, (max: number) => Math.max(4, max)]}
        tick={{ fill: "var(--muted)", fontSize: 11 }}
      />
      <Tooltip
        contentStyle={{
          background: "var(--panel)",
          border: "1px solid var(--line)",
          borderRadius: 8,
        }}
        cursor={{ fill: "var(--hover)" }}
      />
    </>
  );
  return (
    <section className="card chartcard">
      <div className="row between">
        <div>
          <h2>Email activity</h2>
          <small>Sending volume over time</small>
        </div>
        <select
          aria-label="Activity period"
          value={period}
          onChange={(e) => set(e.target.value)}
        >
          <option>Weekly</option>
          <option>Monthly</option>
        </select>
      </div>
      <div className="legend">
        <i />
        Sent
        <i />
        Failed
      </div>
      <div className="plot">
        {points.every((p) => p.Sent === 0 && p.Failed === 0) && (
          <span className="plotempty">
            No submissions this {n === 7 ? "week" : "month"}
          </span>
        )}
        <ResponsiveContainer width="100%" height="100%">
          {n === 7 ? (
            <BarChart data={points} barGap={3}>
              {axis}
              <Bar
                dataKey="Sent"
                fill="#7567df"
                radius={[4, 4, 0, 0]}
                maxBarSize={25}
              />
              <Bar
                dataKey="Failed"
                fill="#f3aa8d"
                radius={[4, 4, 0, 0]}
                maxBarSize={12}
              />
            </BarChart>
          ) : (
            <AreaChart data={points}>
              {axis}
              <Area
                dataKey="Sent"
                stroke="#7366df"
                fill="#7366df"
                fillOpacity={0.12}
              />
              <Area dataKey="Failed" stroke="#d18b70" fill="none" />
            </AreaChart>
          )}
        </ResponsiveContainer>
      </div>
    </section>
  );
}
export function Quota({ w }: { w: Workspace }) {
  let used = w.used,
    pct = Math.min(100, Math.round((used / w.limit) * 100));
  return (
    <section className="card quotacard">
      <div className="row between">
        <h2>Daily sending quota</h2>
        <Gauge size={18} className="muted" />
      </div>
      <small>Per connected sender</small>
      <div className="quota-number">
        {used}
        <span> / {w.limit} emails</span>
      </div>
      <div className="track">
        <i style={{ width: pct + "%" }} />
      </div>
      <div className="row between small">
        <span>{pct}% used</span>
        <b>{Math.max(0, w.limit - used)} remaining</b>
      </div>
      <div className="quotafoot">
        <Clock size={14} /> Resets at midnight · {w.timezone}
      </div>
    </section>
  );
}
export function Dashboard({ w, go }: { w: Workspace; go: (p: Page) => void }) {
  let sent = w.jobs.filter(
    (j) =>
      j.sent &&
      day(new Date(j.sent), w.timezone) === day(new Date(), w.timezone),
  ).length;
  let metrics = [
    {
      label: "Total recipients",
      n: w.recipients.length,
      icon: Users,
      tone: "purple",
      caption: "In your audience",
    },
    {
      label: "Emails sent today",
      n: sent,
      icon: Send,
      tone: "mint",
      caption: "Submitted to Gmail",
    },
    {
      label: "Scheduled campaigns",
      n: w.campaigns.filter((c) => c.status === "Scheduled").length,
      icon: CalendarClock,
      tone: "amber",
      caption: "Waiting to send",
    },
    {
      label: "Total campaigns",
      n: w.campaigns.length,
      icon: Layers,
      tone: "blue",
      caption: "Across all statuses",
    },
  ];
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Dashboard</h1>
          <p>A clear view of your email workspace.</p>
        </div>
        <div className="date">
          <CalendarDays size={15} />
          {new Date().toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
            timeZone: w.timezone,
          })}
        </div>
      </div>
      <section className="hero">
        <img src="/flight.svg" alt="" className="plane" />
        <div className="herocopy">
          <span className="herolabel">
            <Radio size={14} /> CAMPAIGN WORKSPACE
          </span>
          <h2>Your campaign command center</h2>
          <p>
            Manage your audience, campaigns, and email delivery in one place.
          </p>
          <div className="row">
            <Button onClick={() => go("Create Campaign")}>
              <Plus size={15} />
              Create campaign
            </Button>
            <button className="herolink" onClick={() => go("Import Excel")}>
              <FileUp size={15} /> Import recipients
            </button>
          </div>
        </div>
      </section>
      <div className="sectionline">
        <h2>Workspace overview</h2>
        <span>
          <i className="dot" />{" "}
          {w.sender ? "Sender connected" : "Workspace ready"}
        </span>
      </div>
      <div className="metrics">
        {metrics.map((m) => (
          <div className="card metric" key={m.label}>
            <div className="row between">
              <IconBox icon={m.icon} tone={m.tone} />
            </div>
            <div className="metricvalue">{m.n.toLocaleString()}</div>
            <strong>{m.label}</strong>
            <small>{m.caption}</small>
          </div>
        ))}
      </div>
      <div className="analyticsgrid">
        <ActivityChart w={w} />
        <Quota w={w} />
      </div>
      <div className="analyticsgrid">
        <section className="card">
          <div className="row between">
            <h2>Recent campaigns</h2>
            <button className="textbtn" onClick={() => go("All Campaigns")}>
              View all <ChevronRight size={14} />
            </button>
          </div>
          {w.campaigns.length ? (
            w.campaigns.slice(0, 4).map((c) => (
              <div className="listrow" key={c.id}>
                {c.name}
                <Badge>{c.status}</Badge>
              </div>
            ))
          ) : (
            <Empty
              icon={Layers}
              title="No campaigns yet"
              description="Create your first campaign to see it here."
            />
          )}
        </section>
        <section className="card">
          <h2>Quick actions</h2>
          {(
            [
              [FileUp, "Upload Excel", "Import Excel"],
              [Mail, "Compose email", "Create Campaign"],
              [
                ChartNoAxesColumnIncreasing,
                "View reports",
                "Reports and Analytics",
              ],
            ] as const
          ).map(([I, l, p]) => (
            <button key={l} className="actionitem" onClick={() => go(p)}>
              <I size={16} />
              {l}
              <ArrowUpRight size={14} />
            </button>
          ))}
        </section>
      </div>
      <ReportSummary w={w} />
      <section className="card">
        <h2>Recent activity</h2>
        {w.jobs.length ? (
          w.jobs
            .slice()
            .sort((a, b) =>
              (b.sent || b.scheduled).localeCompare(a.sent || a.scheduled),
            )
            .slice(0, 5)
            .map((j) => (
              <div key={j.id} className="listrow">
                {j.email}
                <Badge>{j.status}</Badge>
              </div>
            ))
        ) : (
          <Empty icon={Activity} title="No sending activity yet" />
        )}
      </section>
    </>
  );
}
export function ReportSummary({ w }: { w: Workspace }) {
  let groups = [
    ["Successful submissions", "Sent", "#26a581", Check],
    ["Failed emails", "Failed", "#e39979", TriangleAlert],
    ["Pending emails", "Pending", "#8172df", Clock],
  ] as const;
  const counts = new Map<string, number>();
  for (const job of w.jobs) {
    counts.set(job.status, (counts.get(job.status) || 0) + 1);
  }
  for (const campaign of w.campaigns) {
    for (const [status, count] of Object.entries(campaign.historyTotals || {})) {
      counts.set(status, (counts.get(status) || 0) + count);
    }
  }
  let data = Array.from(counts).map(
    ([name, value], i) => ({
      name,
      value,
      color:
        groups.find((g) => g[1] === name)?.[2] ||
        ["#4887cc", "#989db5", "#c094da"][i % 3],
    }),
  );
  return (
    <section className="card">
      <h2>Sending status</h2>
      <div className="statusgrid">
        <div className="donut">
          {data.length ? (
            <PieChart width={100} height={100}>
              <Pie
                data={data}
                innerRadius={32}
                outerRadius={44}
                dataKey="value"
              >
                {data.map((d) => (
                  <Cell key={d.name} fill={d.color} />
                ))}
              </Pie>
              <Tooltip />
            </PieChart>
          ) : (
            <div className="ring">0</div>
          )}
        </div>
        {groups.map(([l, k, col, I]) => (
          <div key={k}>
            <I size={17} color={col} />
            <h2>
              {
                k === "Pending"
                  ? ["Pending", "Retry Scheduled", "Processing"].reduce(
                      (total, status) => total + (counts.get(status) || 0), 0,
                    )
                  : counts.get(k) || 0
              }
            </h2>
            <small>{l}</small>
          </div>
        ))}
      </div>
    </section>
  );
}
