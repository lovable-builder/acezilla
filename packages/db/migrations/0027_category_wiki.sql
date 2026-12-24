-- Wikipedia article titles whose page views are a free, key-less interest signal for a category.
alter table categories add column wiki_articles text[] not null default '{}';
