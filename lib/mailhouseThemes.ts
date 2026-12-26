export const MAILHOUSE_CAMPAIGN_THEMES = [
  'amber',
  'midnight',
  'violet',
  'ocean',
  'forest',
  'rose',
  'slate',
  'citrus',
  'ruby',
  'lavender'
] as const;

export type MailhouseCampaignTheme = typeof MAILHOUSE_CAMPAIGN_THEMES[number];

export const MAILHOUSE_CAMPAIGN_THEME_LABELS: Record<MailhouseCampaignTheme, string> = {
  amber: 'Amber / Online Bar',
  midnight: 'Midnight and gold',
  violet: 'Violet and lime',
  ocean: 'Ocean blue',
  forest: 'Forest green',
  rose: 'Rose blush',
  slate: 'Modern slate',
  citrus: 'Citrus grove',
  ruby: 'Ruby red',
  lavender: 'Soft lavender'
};

export const MAILHOUSE_CAMPAIGN_PALETTES: Record<MailhouseCampaignTheme, {
  background: string;
  panel: string;
  foreground: string;
  muted: string;
  accent: string;
  buttonText: string;
}> = {
  amber: { background: '#fff7e8', panel: '#ffffff', foreground: '#1c140d', muted: '#57534e', accent: '#f59e0b', buttonText: '#1c140d' },
  midnight: { background: '#101827', panel: '#1e293b', foreground: '#f8fafc', muted: '#cbd5e1', accent: '#fbbf24', buttonText: '#1c140d' },
  violet: { background: '#231447', panel: '#39236b', foreground: '#ffffff', muted: '#e9ddff', accent: '#c4f45b', buttonText: '#21133c' },
  ocean: { background: '#eaf6fb', panel: '#ffffff', foreground: '#102a43', muted: '#486581', accent: '#38bdf8', buttonText: '#082f49' },
  forest: { background: '#edf7ef', panel: '#ffffff', foreground: '#163b2a', muted: '#4d6b57', accent: '#34d399', buttonText: '#063b2e' },
  rose: { background: '#fff1f2', panel: '#ffffff', foreground: '#4a1d2b', muted: '#7a4e58', accent: '#fb7185', buttonText: '#4c0519' },
  slate: { background: '#f1f5f9', panel: '#ffffff', foreground: '#0f172a', muted: '#475569', accent: '#94a3b8', buttonText: '#0f172a' },
  citrus: { background: '#f7fee7', panel: '#ffffff', foreground: '#283618', muted: '#596345', accent: '#a3e635', buttonText: '#1a2e05' },
  ruby: { background: '#fff1f2', panel: '#ffffff', foreground: '#3f0d12', muted: '#7f1d1d', accent: '#ef4444', buttonText: '#ffffff' },
  lavender: { background: '#f5f3ff', panel: '#ffffff', foreground: '#2e1065', muted: '#6b5b92', accent: '#a78bfa', buttonText: '#2e1065' }
};
