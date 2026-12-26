import { Link } from 'react-router';
import { BuildWithApp, formatDate } from '../api';
import { StatusBadge } from './kit';

export const BuildList = ({ builds }: { builds: BuildWithApp[] }) => (
  <ul className="divide-y divide-line">
    {builds.map((b) => (
      <li key={b.id}>
        <Link to={`/builds/${b.id}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg px-2 py-3 hover:bg-sunken">
          <span className="min-w-0">
            <span className="font-semibold">{b.appName}</span>{' '}
            <span className="text-sm text-muted">الإصدار <bdi>{b.versionName}</bdi></span>
            <span className="block text-sm text-muted">{formatDate(b.createdAt)}</span>
          </span>
          <StatusBadge status={b.status} />
        </Link>
      </li>
    ))}
  </ul>
);
