// Commit messages and PR titles are Conventional Commits (https://www.conventionalcommits.org).
// Checked by the husky commit-msg hook and, for PR titles, by .github/workflows/pr-title.yml.
// PRs are squash-merged with the title as the subject; release-please (release-please-config.json)
// reads those commits to pick the next version and write CHANGELOG.md.
export default {
  extends: ['@commitlint/config-conventional'],
};
