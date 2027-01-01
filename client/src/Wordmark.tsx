import { Mark } from './icons'
import { Link } from './router'

export function Wordmark({ className }: { className?: string }) {
	return (
		<Link href="/" className={className ? `wordmark ${className}` : 'wordmark'}>
			Compendium
			<Mark />
		</Link>
	)
}
