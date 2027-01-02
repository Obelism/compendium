import { Mark } from './icons'
import { Link } from './router'
import { useCopy, useMe } from './local'

export function Wordmark({ className }: { className?: string }) {
	const logo = useCopy((copy) => copy.logo, 'logo')
	const name = useMe()?.instance || 'Compendium'
	const classes = ['wordmark', logo && 'logo', className]
	return (
		<Link href="/" className={classes.filter(Boolean).join(' ')}>
			{logo ? (
				<picture>
					{logo.dark && (
						<source media="(prefers-color-scheme: dark)" srcSet={logo.dark} />
					)}
					<img src={logo.light} alt={name} />
				</picture>
			) : (
				<>
					Compendium
					<Mark />
				</>
			)}
		</Link>
	)
}
