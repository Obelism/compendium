import { SHARED_SLUG } from '../../src/service/shared'
import type { Project, Tree } from './api'
import { useView } from './local'
import { listProjects, projectTree } from './local/views'

const NONE: Project[] = []

export const useProjects = () => useView(listProjects, 'projects') ?? NONE

export const useTree = (slug: string | undefined): Tree | undefined =>
	useView(
		(copy) => (slug ? projectTree(copy, slug) : undefined),
		`tree ${slug}`,
	)

export const mayBeParent = (project: Project) =>
	!project.parent && project.slug !== SHARED_SLUG
