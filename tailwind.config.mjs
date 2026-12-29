import colors from 'tailwindcss/colors';
import plugin from 'tailwindcss/plugin';

// Dark mode lives here, not in `dark:` classes. Background, text and border colors that should change
// are CSS variables: the stock Tailwind color in light mode, and a dark counterpart under `html.dark`.
// So `bg-white` means "panel" and `text-gray-900` means "main text" in both themes, including in HTML
// built at runtime. Strong colors (bg-*-500 and up, text-white) are the same in both.
// For something that must stay white in dark mode, use `bg-pure-white`.

const HUES = ['blue', 'red', 'green', 'amber', 'yellow', 'purple', 'orange'];
const light = {};
const dark = {};

const rgb = hex => {
	const h = hex.length === 4 ? hex.replace(/[^#]/g, '$&$&') : hex;
	return [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
};
const mix = (a, b, share) => rgb(a).map((v, i) => Math.round(v * share + rgb(b)[i] * (1 - share)));

/** Register one themed color and return what Tailwind should emit for it. */
const themed = (role, name, day, night) => {
	const id = `--${role}-${name}`;
	light[id] = rgb(day).join(' ');
	dark[id] = (Array.isArray(night) ? night : rgb(night)).join(' ');
	return `rgb(var(${id}) / <alpha-value>)`;
};
const scale = (role, hue, nights) => Object.fromEntries(
	Object.entries(nights).map(([shade, night]) => [shade, themed(role, `${hue}-${shade}`, colors[hue][shade], night)]));
const perHue = make => Object.fromEntries(HUES.map(hue => [hue, make(hue, colors[hue])]));

const gray = colors.gray;

const backgroundColor = {
	white: themed('bg', 'white', '#ffffff', gray[800]),
	'pure-white': '#ffffff',
	gray: scale('bg', 'gray', { 50: gray[900], 100: '#2b3646', 200: gray[700], 300: gray[600] }),
	...perHue((hue, c) => scale('bg', hue, {
		50: mix(c[900], gray[900], 0.4), 100: mix(c[900], gray[900], 0.6), 200: mix(c[900], gray[900], 0.85),
	})),
};
const textColor = {
	black: themed('text', 'black', '#000000', gray[100]),
	gray: scale('text', 'gray', {
		400: '#8d97a6', 500: '#a3acb9', 600: '#b8c0cb', 700: gray[300], 800: gray[200], 900: gray[100],
	}),
	...perHue((hue, c) => scale('text', hue, { 500: c[400], 600: c[400], 700: c[300], 800: c[200], 900: c[100] })),
};
const borderColor = {
	DEFAULT: themed('border', 'default', gray[200], gray[700]),
	gray: scale('border', 'gray', { 200: gray[700], 300: gray[600] }),
	...perHue((hue, c) => scale('border', hue, {
		200: mix(c[800], gray[800], 0.7), 300: mix(c[700], gray[800], 0.7),
	})),
};

/** @type {import('tailwindcss').Config} */
export default {
	content: ['./src/**/*.{astro,html,js,jsx,md,mdx,svelte,ts,tsx,vue}'],
	darkMode: 'class',
	theme: {
		extend: { backgroundColor, textColor, borderColor },
	},
	plugins: [plugin(({ addBase }) => addBase({
		':root': { ...light, 'color-scheme': 'light' },
		'html.dark': { ...dark, 'color-scheme': 'dark' },
		'html.dark :is(input:not([type=checkbox]), textarea, select)': { backgroundColor: gray[900] },
	}))],
	important: true,
	safelist: [
		'!text-left',
	],
};
