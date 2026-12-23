// Shared by the picker and the indexer. Configuration evidence is read separately.
const formats = [
  [/\.py$/i, 'python'],
  [/\.tsx$/i, 'tsx'],
  [/\.[cm]?ts$/i, 'typescript'],
  [/\.[cm]?jsx?$/i, 'javascript'],
  [/\.(?:c|cc|cp|cpp|cxx|c\+\+|h|hh|hpp|hxx|h\+\+|ipp|inl|tpp)$/i, 'cpp'],
  [/\.(?:go|java|kt|kts|rs|rb|php|sh|bash|zsh)$/i, 'lexical'],
];

export function sourceLanguage(path) {
  return formats.find(([pattern]) => pattern.test(path))?.[1];
}

export const isMarkdown = path => /\.(?:md|mdx|markdown|mdown|mkd|mkdn)$/i.test(path);

export function sourceExtensions(files) {
  return [...new Set(files.filter(file => sourceLanguage(file.path))
    .map(({path}) => path.slice(path.lastIndexOf('.')).toLowerCase()))].sort();
}
