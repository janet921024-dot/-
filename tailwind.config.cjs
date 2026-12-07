// 顏色改用 CSS 變數，白天／黑夜模式只要換變數（見 src/tailwind.css）
const names = ['blue', 'red', 'green', 'purple', 'yellow', 'emerald'];
const steps = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const v = (name) => `rgb(var(--c-${name}) / <alpha-value>)`;
const colors = Object.fromEntries(names.map(n => [n, Object.fromEntries(steps.map(s => [s, v(`${n}-${s}`)]))]));
module.exports = {
  content: ['src/**/*.{jsx,html}'],
  theme: {
    extend: {
      colors: { ...colors, white: v('white'), ink: v('ink') },
    },
  },
};
