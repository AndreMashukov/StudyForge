import { LinkTabs } from '@admin/components/ui/LinkTabs';

interface IGoldenDatasetTabsProps {
  active: 'questions' | 'experiments';
}

export function GoldenDatasetTabs({ active }: IGoldenDatasetTabsProps) {
  return (
    <LinkTabs
      label="Golden dataset"
      tabs={[
        {
          href: '/evaluations/golden-dataset',
          label: 'Questions',
          active: active === 'questions',
        },
        {
          href: '/evaluations/golden-dataset/experiments',
          label: 'Experiments',
          active: active === 'experiments',
        },
      ]}
    />
  );
}
