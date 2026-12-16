const retentionMs = 45 * 24 * 60 * 60 * 1000;
const retainedStatuses = ["Sent", "Failed", "Skipped", "Cancelled"];
export const historyBatchSize = 100;

export async function pruneEmailHistory(s, date = new Date()) {
  const cutoff = new Date(date.getTime() - retentionMs).toISOString();
  return s.atomic(async (tx) => {
    const expired = await s.expiredJobs(retainedStatuses, cutoff, historyBatchSize, tx);
    const totalsByCampaign = new Map();
    for (const job of expired) {
      if (!totalsByCampaign.has(job.campaignId)) {
        totalsByCampaign.set(job.campaignId, {});
      }
      const totals = totalsByCampaign.get(job.campaignId);
      totals[job.status] = (totals[job.status] || 0) + 1;
    }
    for (const [campaignId, totals] of totalsByCampaign) {
      const campaign = await s.get("campaigns", campaignId, tx);
      if (!campaign) continue;
      const historyTotals = { ...campaign.historyTotals };
      for (const [status, count] of Object.entries(totals)) {
        historyTotals[status] = (historyTotals[status] || 0) + count;
      }
      await s.update("campaigns", campaignId, { ...campaign, historyTotals }, tx);
    }
    for (const job of expired) await s.del("jobs", job.id, tx);
    return expired.length;
  });
}
