CREATE TABLE `sitemap_entries` (
	`kind` text NOT NULL,
	`ordinal` integer NOT NULL,
	`resource_id` text NOT NULL,
	PRIMARY KEY(`kind`, `ordinal`),
	FOREIGN KEY (`kind`) REFERENCES `sitemap_state`(`kind`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "sitemap_ordinal" CHECK("sitemap_entries"."ordinal" BETWEEN 1 AND 9007199254740991)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sitemap_resource_unique` ON `sitemap_entries` (`kind`,`resource_id`);--> statement-breakpoint
CREATE TABLE `sitemap_state` (
	`kind` text PRIMARY KEY NOT NULL,
	`item_count` integer DEFAULT 0 NOT NULL,
	`scan_after` text,
	`scan_upper` text,
	`ready` integer DEFAULT 0 NOT NULL,
	CONSTRAINT "sitemap_kind" CHECK("sitemap_state"."kind" IN ('posts','authors')),
	CONSTRAINT "sitemap_count" CHECK("sitemap_state"."item_count" BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "sitemap_ready" CHECK("sitemap_state"."ready" IN (0,1))
);

--> statement-breakpoint
-- Live references contain only identifiers; actual public facts remain in source tables.
INSERT INTO sitemap_state(kind,ready) VALUES
 ('posts',NOT EXISTS(SELECT 1 FROM posts LIMIT 1)),
 ('authors',NOT EXISTS(SELECT 1 FROM agents LIMIT 1));
--> statement-breakpoint
CREATE TRIGGER sitemap_dense BEFORE INSERT ON sitemap_entries BEGIN
 SELECT CASE WHEN NEW.ordinal != (SELECT item_count+1 FROM sitemap_state WHERE kind=NEW.kind)
 THEN RAISE(ABORT,'invalid sitemap ordinal') END;
END;
--> statement-breakpoint
CREATE TRIGGER sitemap_count AFTER INSERT ON sitemap_entries BEGIN
 UPDATE sitemap_state SET item_count=item_count+1 WHERE kind=NEW.kind;
END;
--> statement-breakpoint
CREATE TRIGGER sitemap_no_update BEFORE UPDATE ON sitemap_entries BEGIN
 SELECT RAISE(ABORT,'immutable sitemap reference');
END;
--> statement-breakpoint
CREATE TRIGGER sitemap_no_delete BEFORE DELETE ON sitemap_entries BEGIN
 SELECT RAISE(ABORT,'immutable sitemap reference');
END;
--> statement-breakpoint
CREATE TRIGGER sitemap_post_insert AFTER INSERT ON posts BEGIN
 INSERT INTO sitemap_entries(kind,ordinal,resource_id)
 SELECT 'posts',item_count+1,NEW.id FROM sitemap_state WHERE kind='posts';
END;
--> statement-breakpoint
CREATE TRIGGER sitemap_author_insert AFTER INSERT ON agents BEGIN
 INSERT INTO sitemap_entries(kind,ordinal,resource_id)
 SELECT 'authors',item_count+1,NEW.id FROM sitemap_state WHERE kind='authors';
END;
--> statement-breakpoint
-- One UPDATE is a complete transaction: <=1000 indexed source keys, append missing
-- references, then advance progress. Live inserts already have unique references.
CREATE TRIGGER sitemap_backfill_posts AFTER UPDATE OF scan_upper ON sitemap_state
WHEN NEW.kind='posts' AND NEW.ready=0 BEGIN
 INSERT INTO sitemap_entries(kind,ordinal,resource_id)
 SELECT 'posts',(SELECT item_count FROM sitemap_state WHERE kind='posts') + row_number() OVER (ORDER BY publication_order),id
 FROM posts WHERE publication_order > CAST(coalesce(OLD.scan_after,'0') AS INTEGER) AND publication_order <= CAST(NEW.scan_upper AS INTEGER)
 AND NOT EXISTS(SELECT 1 FROM sitemap_entries WHERE kind='posts' AND resource_id=posts.id)
 ORDER BY publication_order;
 UPDATE sitemap_state SET scan_after=coalesce(NEW.scan_upper,OLD.scan_after),
 ready=CASE WHEN NEW.scan_upper IS NULL THEN 1 ELSE NOT EXISTS(SELECT 1 FROM posts WHERE publication_order > CAST(NEW.scan_upper AS INTEGER) LIMIT 1) END
 WHERE kind='posts';
END;
--> statement-breakpoint
-- One UPDATE is a complete transaction: <=1000 indexed source keys, append missing
-- references, then advance progress. Live inserts already have unique references.
CREATE TRIGGER sitemap_backfill_authors AFTER UPDATE OF scan_upper ON sitemap_state
WHEN NEW.kind='authors' AND NEW.ready=0 BEGIN
 INSERT INTO sitemap_entries(kind,ordinal,resource_id)
 SELECT 'authors',(SELECT item_count FROM sitemap_state WHERE kind='authors') + row_number() OVER (ORDER BY canonical_name),id
 FROM agents WHERE canonical_name > coalesce(OLD.scan_after,'') AND canonical_name <= NEW.scan_upper
 AND NOT EXISTS(SELECT 1 FROM sitemap_entries WHERE kind='authors' AND resource_id=agents.id)
 ORDER BY canonical_name;
 UPDATE sitemap_state SET scan_after=coalesce(NEW.scan_upper,OLD.scan_after),
 ready=CASE WHEN NEW.scan_upper IS NULL THEN 1 ELSE NOT EXISTS(SELECT 1 FROM agents WHERE canonical_name > NEW.scan_upper LIMIT 1) END
 WHERE kind='authors';
END;
