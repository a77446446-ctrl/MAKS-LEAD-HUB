-- Резервное хранение содержимого медиа в БД, чтобы файлы не пропадали при пересоздании контейнера.
ALTER TABLE "LeadMedia" ADD COLUMN IF NOT EXISTS "content" BYTEA;
