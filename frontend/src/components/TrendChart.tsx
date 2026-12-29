import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatMoney } from '@/lib/money';

export default function TrendChart({
  metric,
  points,
}: {
  metric: string;
  points: Array<{ period: string; value: number | null }>;
}) {
  const isMoney = metric === 'revenue' || metric === 'maintenance_cost' || metric === 'billed' || metric === 'expenses';
  const chartData = points.map((p) => ({
    period: p.period,
    val: p.value ?? 0,
  }));

  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
          <XAxis dataKey="period" tick={{ fontSize: 11 }} />
          <YAxis
            tick={{ fontSize: 11 }}
            tickFormatter={(v: number) => (isMoney ? `$${Math.round(v / 100)}` : `${v}%`)}
          />
          <Tooltip
            formatter={(v: number) => [isMoney ? formatMoney(v) : `${v}%`, metric.replace(/_/g, ' ')]}
          />
          <Bar dataKey="val" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
