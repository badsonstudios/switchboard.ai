// Does this folder's repository run CI? (issue 2143)
//
// "Merge on green CI" means nothing in a repository that has none, so a job
// there waits for the user instead (`effectivePolicy`). The evidence is a CI
// service's own file in the checkout: it costs a few file checks, needs no
// network and no account, and works whoever hosts the repository. A service
// set up entirely on its own website leaves no file, and reads as "none".
import fs from 'fs';
import path from 'path';

const FILES = [
  '.gitlab-ci.yml',
  '.gitlab-ci.yaml',
  'azure-pipelines.yml',
  'azure-pipelines.yaml',
  'bitbucket-pipelines.yml',
  '.circleci/config.yml',
  '.travis.yml',
  '.drone.yml',
  '.woodpecker.yml',
  '.cirrus.yml',
  '.appveyor.yml',
  'appveyor.yml',
  '.buildkite/pipeline.yml',
  'Jenkinsfile',
];
/** Folders whose any YAML file is a pipeline. */
const FOLDERS = ['.github/workflows', '.gitea/workflows', '.forgejo/workflows', '.woodpecker', '.azure-pipelines'];

/** True when a CI service's file is there. Never throws: a folder that cannot be read has none. */
export async function hasCiConfig(root: string): Promise<boolean> {
  for (const dir of FOLDERS) {
    const names = await fs.promises.readdir(path.join(root, dir)).catch(() => [] as string[]);
    if (names.some((n) => /\.ya?ml$/i.test(n))) return true;
  }
  for (const file of FILES) {
    const there = await fs.promises.stat(path.join(root, file)).then(
      (s) => s.isFile(),
      () => false
    );
    if (there) return true;
  }
  return false;
}
