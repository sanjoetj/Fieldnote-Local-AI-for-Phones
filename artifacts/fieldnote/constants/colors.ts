/**
 * Semantic design tokens for the mobile app.
 *
 * These tokens mirror the naming conventions used in web artifacts (index.css)
 * so that multi-artifact projects share a cohesive visual identity.
 *
 * Replace the placeholder values below with values that match the project's
 * brand. If a sibling web artifact exists, read its index.css and convert the
 * HSL values to hex so both artifacts use the same palette.
 *
 * To add dark mode, add a `dark` key with the same token names.
 * The useColors() hook will automatically pick it up.
 */

const colors = {
  light: {
    text: '#25352D',
    tint: '#315B46',
    background: '#F5F3EA',
    foreground: '#25352D',
    card: '#FFFEFA',
    cardForeground: '#25352D',
    primary: '#315B46',
    primaryForeground: '#F9F6EC',
    secondary: '#E8EADF',
    secondaryForeground: '#315344',
    muted: '#ECEBE2',
    mutedForeground: '#788078',
    accent: '#DDAA4D',
    accentForeground: '#342916',
    destructive: '#B9503F',
    destructiveForeground: '#FFFFFF',
    border: '#DEDCCF',
    input: '#DEDCCF',
  },
  dark: {
    text: '#EEEDE5',
    tint: '#A9C6A9',
    background: '#19241E',
    foreground: '#EEEDE5',
    card: '#222F27',
    cardForeground: '#EEEDE5',
    primary: '#A9C6A9',
    primaryForeground: '#17241C',
    secondary: '#2D3A31',
    secondaryForeground: '#E3E8DD',
    muted: '#29352D',
    mutedForeground: '#A3AA9F',
    accent: '#E2B45E',
    accentForeground: '#292014',
    destructive: '#E1806E',
    destructiveForeground: '#251916',
    border: '#3C493F',
    input: '#3C493F',
  },
  radius: 18,
};

export default colors;
