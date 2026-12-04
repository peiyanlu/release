import { Octokit } from '@octokit/rest'
import { ChildLogger, type CreatePullRequestOptions, type CreateReleaseOptions } from '../core/index.ts'


export interface GithubOptions {
  /**
   * 用于通过 GitHub API 进行身份验证的 GitHub Personal Access Token。
   */
  token?: string
  /**
   * 用于发起 API 请求的 GitHub Octokit 实例。
   */
  octokit?: Octokit
  /**
   * GitHub 仓库的所有者（用户名或组织）。
   * 如果未提供，则会从远程仓库 URL 中自动推断。
   */
  owner?: string
  /**
   * 用于创建 Release 的 GitHub 项目（仓库）名称。
   * 如果未提供，则会从远程仓库 URL 中自动推断。
   */
  repo?: string
  /**
   * 浏览器模式，在浏览器中打开 GitHub 的新建 release 页面。
   */
  browser?: boolean
}

export interface GithubCreatePullRequestOptions extends CreatePullRequestOptions {
  draft?: boolean
}

export interface GithubCreateReleaseOptions extends CreateReleaseOptions {
  draft?: boolean
  /** glob 模式匹配 */
  assets?: string[]
}

export interface UploadAssetsOptions {
  owner: string
  repo: string
  release_id: number
  /** 文件路径 */
  assets: string[]
  logger?: ChildLogger
}

export interface DeleteAssetsOptions {
  owner: string
  repo: string
  /** assets id & name */
  assets: { id: number; name: string; }[]
  logger?: ChildLogger
}

export interface GetReleaseOptions {
  owner: string
  repo: string
  tag: string
}

export type RepositoryId = [ owner: string, repo: string ]

export interface ListPullRequestOptions {
  owner: string
  repo: string
  from: string
}
