-- One disposable catalog record seeded with public Episode 210 metadata.
-- Match MySqlFixture.SchemaVariant.NullablePlayback before the Omny-only row.
ALTER TABLE Episode MODIFY AudioUrl VARCHAR(2000) NULL, MODIFY DurationSeconds INT NULL;
START TRANSACTION;
-- Homepage composition requires a currently active banner. This entry is test-only.
INSERT INTO Banner (Name, UrlImage, StartDate, EndDate, Status, Active, `Order`) VALUES
  ('Destaque de teste', 'https://cafedebug-uploads.s3.us-east-2.amazonaws.com/papo-produto.jpg', '2020-01-01', '2099-12-31', 'published', 1, 1);
INSERT INTO Category (Id, Name, `Key`) VALUES (1, 'Carreira', 'carreira');
INSERT INTO Guest (Id, Name, ProfilePhotoUrl, JobTitle, Company) VALUES (4, 'Reginaldo', NULL, 'Developer', 'Builders');
INSERT INTO Episode (Id, Slug, Title, Description, ShortDescription, Url, ImageUrl, PublishedAt, Status, Number, CategoryId) VALUES (210, 'ep-210-produto-alem-das-features-o-que-todo-dev-precisa-entender-com-erika-oliveira', '#197 Produto além das features: O que todo dev precisa entender com Erika Oliveira', '<p>Conversa sobre produto e carreira.</p>', 'Conversa sobre produto e carreira.', 'https://omny.fm/shows/caf-debug-seu-podcast-de-tecnologia/197-produto-al-m-das-features-o-que-todo-dev-precisa-entender-com-erika-oliveira', 'https://cafedebug-uploads.s3.us-east-2.amazonaws.com/papo-produto.jpg', '2026-08-27', 'published', 210, 1);
INSERT INTO EpisodeGuest (EpisodeId, GuestId, DisplayOrder) VALUES (210, 4, 0);
COMMIT;
