// All public copy and links. Slots in {BRACES} are filled at go-live (see server/golive.sh).
export const site = {
  name: 'Qflip',
  ticker: 'QFLIP',
  url: 'https://qflip.xyz',
  description:
    'Heads or tails, decided by a real IBM quantum computer. Flip a coin or run a fair draw, every result logged on Robinhood Chain with its job ID.',
  x: 'https://x.com/qflipHQ',
  tg: 'https://t.me/qflipHQ',
  github: '', // set when the public repo exists; nothing is shown until then
  explorer: 'https://explorer.mainnet.chain.robinhood.com',
  ca: '{CA}', // token CA, filled at T0
  ponsUrl: '', // filled at T0
};

export const nav = [
  { href: '/', label: 'Flip' },
  { href: '/draw', label: 'Draw' },
  { href: '/proof', label: 'Proof' },
  { href: '/docs', label: 'Docs' },
];
