export const Colors = {
  primary: '#0f766e',
  primaryLight: '#0f766e',
  primaryTint: '#e4f2ee',
  brandNavy: '#1a3a5c',
  primaryDark: '#115e59',
  accent: '#c8102e',
  accentLight: '#e8384f',
  surface: '#f5f7fa',
  surfaceAlt: '#eef2f6',
  white: '#ffffff',
  border: '#dce4ee',
  borderLight: '#edf1f5',
  text: '#0f172a',
  textMuted: '#475569',
  textLight: '#64748b',
  success: '#15803d',
  successBg: '#f0fdf4',
  danger: '#b91c1c',
  dangerBg: '#fef2f2',
  warning: '#a16207',
  warningBg: '#fffbeb',
  info: '#2563eb',
  infoBg: '#eff6ff',
};

export const Spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
};

export const Radius = {
  sm: 6,
  md: 10,
  lg: 14,
  xl: 20,
  full: 999,
};

export const FontSize = {
  xs: 12,
  sm: 14,
  md: 16,
  lg: 18,
  xl: 21,
  xxl: 26,
  xxxl: 30,
};

export const FontWeight = {
  regular: '400' as const,
  medium: '500' as const,
  semibold: '600' as const,
  bold: '700' as const,
};

export const Shadow = {
  sm: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.025,
    shadowRadius: 2,
    elevation: 1,
  },
  md: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 4,
  },
};