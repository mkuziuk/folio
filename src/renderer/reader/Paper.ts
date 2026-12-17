import type { Paper } from '../../shared/model'

export const papers: Record<
  Paper,
  { name: string; bg: string; ink: string; dark?: boolean; accent: string }
> = {
  paper: { name: 'Paper', bg: '#fbfaf7', ink: '#28251f', accent: '#b44b25' },
  white: { name: 'White', bg: '#ffffff', ink: '#1a1b1c', accent: '#b44b25' },
  cream: { name: 'Sepia', bg: '#f3e7d0', ink: '#493624', accent: '#a44625' },
  mist: { name: 'Quiet', bg: '#e0e7e2', ink: '#243a31', accent: '#37634d' },
  dusk: { name: 'Dusk', bg: '#33312e', ink: '#e2d9c7', dark: true, accent: '#efaa7f' },
  night: { name: 'Night', bg: '#171817', ink: '#d9dad6', dark: true, accent: '#f59a76' },
}
