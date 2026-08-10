// Regenerates all three frequency tables under data/. Run with `npm run data`;
// add `-- --refresh` to re-download the upstream sources instead of reusing the
// copies cached in data/sources/.
//
// The generated JSON is committed, so the app itself never needs the network.

const builders = [
  ['chinese', require('./build-chinese')],
  ['french', require('./build-french')],
  ['japanese', require('./build-japanese')],
];

const only = process.argv.slice(2).filter(a => !a.startsWith('--'));

for (const [name, build] of builders) {
  if (only.length && !only.includes(name)) continue;
  console.log(`build-data: ${name}`);
  build();
}
