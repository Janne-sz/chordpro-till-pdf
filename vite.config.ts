import { defineConfig } from 'vite';

const repository = process.env.GITHUB_REPOSITORY?.split('/')[1] ?? '';
const isUserPage = repository.endsWith('.github.io');
const base = process.env.GITHUB_ACTIONS && repository && !isUserPage ? `/${repository}/` : './';

export default defineConfig({ base, build: { outDir: 'dist' } });
