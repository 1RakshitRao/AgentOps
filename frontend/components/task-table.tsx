'use client'

import { DOMAIN_LABELS, SOURCE_LABELS } from '@/lib/mock-data'
import { formatLatency, timeAgo } from '@/lib/format'
import type { Task } from '@/lib/types'
import {
  ConfidenceBadge,
  PriorityBadge,
  StatusBadge,
  TierBadge,
} from '@/components/badges'

export function TaskTable({ tasks }: { tasks: Task[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[820px] border-collapse text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs font-medium text-muted-foreground">
            <th className="px-4 py-2.5 font-medium">Task</th>
            <th className="px-4 py-2.5 font-medium">Domain</th>
            <th className="px-4 py-2.5 font-medium">Priority</th>
            <th className="px-4 py-2.5 font-medium">Status</th>
            <th className="px-4 py-2.5 font-medium">Model</th>
            <th className="px-4 py-2.5 text-right font-medium">Confidence</th>
            <th className="px-4 py-2.5 text-right font-medium">Latency</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((t) => (
            <tr
              key={t.id}
              className="border-b border-border/60 transition-colors last:border-0 hover:bg-muted/40"
            >
              <td className="px-4 py-3">
                <div className="flex flex-col">
                  <span className="font-mono text-xs font-medium">{t.id}</span>
                  <span className="mt-0.5 max-w-[240px] truncate text-xs text-muted-foreground">
                    {t.summary}
                  </span>
                </div>
              </td>
              <td className="px-4 py-3">
                <div className="flex flex-col">
                  <span className="text-sm">{DOMAIN_LABELS[t.domain]}</span>
                  <span className="text-[11px] text-muted-foreground">
                    {SOURCE_LABELS[t.source]} · {timeAgo(t.createdAt)}
                  </span>
                </div>
              </td>
              <td className="px-4 py-3">
                <PriorityBadge priority={t.priority} />
              </td>
              <td className="px-4 py-3">
                <StatusBadge status={t.status} />
              </td>
              <td className="px-4 py-3">
                <TierBadge tier={t.modelTier} />
              </td>
              <td className="px-4 py-3 text-right">
                <ConfidenceBadge value={t.confidence} />
              </td>
              <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-muted-foreground">
                {formatLatency(t.latencyMs)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
