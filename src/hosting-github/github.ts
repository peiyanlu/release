import { Octokit } from '@octokit/rest'
import { getGithubUrl } from '@peiyanlu/cli-utils'
import { gitBranchCurrent } from '@peiyanlu/git-utils'
import { dedent, isEmpty, newline, sleep, throwError, tryCall } from '@peiyanlu/ts-utils'
import { createReadStream, statSync } from 'node:fs'
import { basename } from 'node:path'
import open from 'open'
import { GitRepositoryHosting, type Project } from '../core/index.ts'
import type {
  DeleteAssetsOptions,
  GetReleaseOptions,
  GithubCreatePullRequestOptions,
  GithubCreateReleaseOptions,
  GithubOptions,
  ListPullRequestOptions,
  RepositoryId,
  UploadAssetsOptions,
} from './github.type.ts'
import { partitionAssets, retry, shouldRetry, truncateBody } from './utils.ts'


export class GithubHosting extends GitRepositoryHosting {
  readonly octokit: Octokit
  readonly browser: boolean
  
  constructor(private readonly options: GithubOptions = {}) {
    const { octokit, token, browser } = options
    
    super()
    
    this.browser = browser ?? (!octokit && !token)
    this.octokit = octokit ?? new Octokit({ auth: token })
  }
  
  async createRelease(options: GithubCreateReleaseOptions): Promise<void> {
    const { project, dryRun, logger, draft, assets = [] } = options
    const { octokit, browser } = this
    
    const releaseData = await project.getReleaseData()
    if (isEmpty(releaseData)) {
      logger?.info('No release data found. Skipping release creation.')
      return
    }
    
    const [ owner, repo ] = await this.getRepositoryId(project)
    
    for (const data of releaseData) {
      if (browser) {
        const params = {
          tag: data.nextTag,
          title: data.title,
          body: truncateBody(data.notes),
          prerelease: data.isPrerelease,
        }
        
        logger?.verbose('Opening release creation page with params:')
        logger?.verbose(params)
        
        if (!dryRun) {
          const url = new URL(`${ getGithubUrl(owner, repo) }/releases/new`)
          Object
            .entries(params)
            .forEach(([ key, value ]) => {
              url.searchParams.set(key, String(value))
            })
          
          await open(url.toString())
          await sleep(1000 * 1.5)
        }
      } else {
        const release = await this.getRelease({ owner, repo, tag: data.nextTag })
        if (release && !release.draft) {
          logger?.verbose(`Release for tag "${ data.nextTag }" already exists.`)
          continue
        }
        
        const params = {
          owner,
          repo,
          draft,
          tag_name: data.nextTag,
          name: data.title,
          body: data.notes,
          prerelease: data.isPrerelease,
          make_latest: (data.isLatest ? undefined : 'false') as 'true' | 'false' | 'legacy' | undefined,
        }
        
        logger?.verbose(`${ release ? 'Updating' : 'Creating' } release with params:`)
        logger?.verbose(params)
        
        if (!dryRun) {
          const result = await retry(
            async () => {
              if (release) {
                const { data } = await octokit.rest.repos.updateRelease({ ...params, release_id: release.id })
                return data
              } else {
                const { data } = await octokit.rest.repos.createRelease({ ...params })
                return data
              }
            },
            { shouldRetry },
          )
          
          if (!result) continue
          
          const [ missedFiles, existsFiles ] = partitionAssets(assets, result.assets)
          
          const existsNames = existsFiles.map(p => basename(p))
          const deleteAssets = result.assets
            .filter(({ name }) => existsNames.includes(name))
          
          await this.deleteAssets({
            owner,
            repo,
            assets: deleteAssets,
          })
          
          await this.uploadAssets({
            owner,
            repo,
            release_id: result.id,
            assets: [ ...missedFiles, ...existsFiles ],
          })
        }
      }
    }
  }
  
  async createPullRequest(options: GithubCreatePullRequestOptions): Promise<void> {
    const { project, dryRun, draft, logger } = options
    let { from, to } = options
    const { octokit, browser } = this
    
    if (browser) {
      throwError('Cannot create a pull request in browser mode.')
    }
    
    const [ owner, repo ] = await this.getRepositoryId(project)
    
    from ||= await gitBranchCurrent()
    to ||= await this.getDefaultBranch(owner, repo)
    
    if (from === to) {
      throwError('Cannot create a pull request from the same branch.')
    }
    
    const [ pr ] = await this.listPullRequest({ owner, repo, from })
    
    if (pr) {
      logger?.info(`Updating existing pull request #${ pr.number }.`)
    }
    
    logger?.verbose('Pull request data:')
    
    if (!pr && draft) {
      logger?.verbose('Draft: true')
    }
    
    const { title, body } = await this.getPullRequestData(project, from, to)
    
    logger?.verbose(`${ from } -> ${ to }`)
    logger?.verbose(`Title: ${ title }`)
    logger?.verbose(`Body:\n\n${ body }`)
    
    if (!dryRun) {
      const params = {
        owner,
        repo,
        title,
        body,
        draft,
      }
      
      await retry(
        async () => {
          if (pr) {
            await octokit.rest.pulls.update({ ...params, pull_number: pr.number })
          } else {
            await octokit.rest.pulls.create({ ...params, base: to, head: from })
          }
        },
        { shouldRetry },
      )
    }
  }
  
  async getRepositoryId(project: Project): Promise<RepositoryId> {
    let { options: { owner, repo } } = this
    const i = project.getHostedGitInfo()
    
    return [ owner ?? (await i).owner, repo ?? (await i).repo ] as RepositoryId
  }
  
  private async deleteAssets(options: DeleteAssetsOptions) {
    const { octokit } = this
    const { owner, repo, assets, logger } = options
    
    if (isEmpty(assets)) {
      return
    }
    
    logger?.verbose('Assets to delete:')
    
    await Promise.all(assets.map(({ id, name }) => {
      logger?.verbose(`- ${ name }`)
      
      return retry(
        () => octokit.rest.repos.deleteReleaseAsset({
          owner,
          repo,
          asset_id: id,
        }),
        { shouldRetry },
      )
    }))
  }
  
  private async uploadAssets(options: UploadAssetsOptions) {
    const { octokit } = this
    const { owner, repo, release_id, assets, logger } = options
    
    if (isEmpty(assets)) {
      return
    }
    
    logger?.verbose('Assets to upload:')
    
    await Promise.all(assets.map(file => {
      logger?.verbose(`- ${ file }`)
      
      return retry(
        () => octokit.rest.repos.uploadReleaseAsset({
          owner,
          repo,
          release_id,
          name: basename(file),
          data: createReadStream(file) as unknown as string,
          headers: {
            'content-type': 'application/octet-stream',
            'content-length': statSync(file).size,
          },
        }),
        { shouldRetry },
      )
    }))
  }
  
  private async getRelease(options: GetReleaseOptions) {
    const { octokit } = this
    
    const { data } = await tryCall(
      () => retry(
        () => octokit.rest.repos.getReleaseByTag({ ...options }),
        { shouldRetry },
      ),
      { data: undefined },
    )
    
    return data
  }
  
  private async listPullRequest(options: ListPullRequestOptions) {
    const { octokit } = this
    const { owner, repo, from } = options
    
    const { data } = await tryCall(
      () => retry(
        () => octokit.rest.pulls.list({
          owner,
          repo,
          head: `${ owner }:${ from }`,
          state: 'open',
        }),
        { shouldRetry },
      ),
      { data: [] },
    )
    
    return data
  }
  
  private async getDefaultBranch(owner: string, repo: string) {
    const { octokit } = this
    
    const { data: { default_branch } } = await tryCall(
      () => retry(
        () => octokit.rest.repos.get({ owner, repo }),
        { shouldRetry },
      ),
      { data: { default_branch: 'master' } },
    )
    
    return default_branch
  }
  
  private async getPullRequestData(project: Project, from: string, to: string) {
    const message = await project.getCommitMessage()
    const title = message.split('\n')[0]
    const updates = project
      .versionUpdates
      .map(({ name, notes }) => `# ${ name }${ newline(2) }${ notes.trim() }`)
      .join(newline(2))
    
    const body = [
      updates,
      dedent(`
        <!--
          Release pull request metadata.
          release-pull-request: true
          release-branch-from: ${ from }
          release-branch-to: ${ to }
        -->
      `),
    ]
      .join(newline(2))
    
    return { title, body }
  }
}

export { Octokit }
