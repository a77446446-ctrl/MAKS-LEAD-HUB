'use client';
import React, { useRef, useState } from 'react';

const mediaUrl = (id: string) => `/api/lead-media/${encodeURIComponent(id)}`;

export function LeadPhotos({ photos }: { photos?: { id: string; mimeType?: string }[] }) {
  const [failed, setFailed] = useState<string[]>([]);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const visible = (photos || []).filter(photo => !failed.includes(photo.id)).slice(0, 7);
  if (!visible.length) return null;

  const videos = visible.filter(item => item.mimeType === 'video/mp4');
  const images = visible.filter(item => item.mimeType !== 'video/mp4');
  const removeFailed = (id: string) => setFailed(current => (current.includes(id) ? current : [...current, id]));

  const openPhoto = (index: number) => {
    setSelectedIndex(index);
    dialog.current?.showModal();
  };

  const selectedPhoto = selectedIndex !== null ? images[selectedIndex] : null;
  const extraCount = images.length > 3 ? images.length - 3 : 0;

  return <div className="mb-3 space-y-2" aria-label="Медиа исходного сообщения">
    {images.length === 1 && (
      <button type="button" aria-haspopup="dialog" aria-label="Увеличить фото 1"
        className="block w-full cursor-zoom-in overflow-hidden border border-black/15 bg-zinc-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
        onClick={() => openPhoto(0)}>
        {/* Фотография защищена сессией и загружается напрямую с того же сайта. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={mediaUrl(images[0].id)} alt="Фотография 1 из сообщения" loading="lazy" decoding="async"
          className="block h-auto max-h-[36rem] w-full object-cover" onError={() => removeFailed(images[0].id)} />
      </button>
    )}

    {images.length === 2 && (
      <div className="grid grid-cols-2 gap-1.5">
        {images.map((photo, index) => (
          <button key={photo.id} type="button" aria-haspopup="dialog" aria-label={`Увеличить фото ${index + 1}`}
            className="block h-56 w-full cursor-zoom-in overflow-hidden border border-black/15 bg-zinc-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
            onClick={() => openPhoto(index)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={mediaUrl(photo.id)} alt={`Фотография ${index + 1} из сообщения`} loading="lazy" decoding="async"
              className="h-full w-full object-cover" onError={() => removeFailed(photo.id)} />
          </button>
        ))}
      </div>
    )}

    {images.length >= 3 && (
      <div className="grid h-64 grid-cols-[2fr_1fr] gap-1.5">
        <button type="button" aria-haspopup="dialog" aria-label="Увеличить фото 1"
          className="block h-full w-full cursor-zoom-in overflow-hidden border border-black/15 bg-zinc-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
          onClick={() => openPhoto(0)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={mediaUrl(images[0].id)} alt="Фотография 1 из сообщения" loading="lazy" decoding="async"
            className="h-full w-full object-cover" onError={() => removeFailed(images[0].id)} />
        </button>
        <div className="grid h-full grid-rows-2 gap-1.5">
          {images.slice(1, 3).map((photo, offset) => {
            const index = offset + 1;
            const showExtra = index === 2 && extraCount > 0;
            return (
              <button key={photo.id} type="button" aria-haspopup="dialog" aria-label={`Увеличить фото ${index + 1}`}
                className="relative block h-full w-full cursor-zoom-in overflow-hidden border border-black/15 bg-zinc-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                onClick={() => openPhoto(index)}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={mediaUrl(photo.id)} alt={`Фотография ${index + 1} из сообщения`} loading="lazy" decoding="async"
                  className="h-full w-full object-cover" onError={() => removeFailed(photo.id)} />
                {showExtra && (
                  <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-sm font-black text-white">
                    +{extraCount} фото
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    )}

    {videos.map((video) => (
      <video key={video.id} controls preload="none" playsInline className="max-h-64 w-full border border-black/15 bg-black" onError={() => removeFailed(video.id)}>
        <source src={mediaUrl(video.id)} type="video/mp4" />
        Ваш браузер не поддерживает видео.
      </video>
    ))}

    <dialog ref={dialog} data-lead-photo aria-label="Просмотр фотографии"
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none items-center justify-center bg-transparent p-4 pt-20 backdrop:bg-black/85 open:flex"
      onClick={event => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
      onClose={() => {
        if (!dialog.current?.open) setSelectedIndex(null);
      }}>
      <button type="button" aria-label="Закрыть фото"
        className="absolute right-4 top-4 grid h-11 w-11 place-items-center border border-white bg-black text-2xl leading-none text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
        onClick={() => dialog.current?.close()}>
        <span aria-hidden="true">×</span>
      </button>
      {selectedPhoto && images.length > 1 && (
        <>
          <button type="button" aria-label="Предыдущее фото"
            className="absolute left-4 top-1/2 -translate-y-1/2 grid h-11 w-11 place-items-center border border-white bg-black text-xl font-bold text-white"
            onClick={() => setSelectedIndex(current => (current === null ? 0 : (current - 1 + images.length) % images.length))}>
            ←
          </button>
          <button type="button" aria-label="Следующее фото"
            className="absolute right-4 top-1/2 -translate-y-1/2 grid h-11 w-11 place-items-center border border-white bg-black text-xl font-bold text-white"
            onClick={() => setSelectedIndex(current => (current === null ? 0 : (current + 1) % images.length))}>
            →
          </button>
        </>
      )}
      {selectedPhoto && selectedIndex !== null && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={mediaUrl(selectedPhoto.id)} alt={`Фотография ${selectedIndex + 1} из сообщения`} className="max-h-full max-w-full object-contain"
          onError={() => dialog.current?.close()} />
      )}
    </dialog>
  </div>;
}
