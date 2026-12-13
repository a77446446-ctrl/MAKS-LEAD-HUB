'use client';
import { useBranding } from '@/components/BrandingProvider';
import Image from 'next/image';
import React from 'react';
import { cn } from '@/lib/utils';

interface LogoProps {
  className?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}

export function Logo({ className, size = 'lg' }: LogoProps) {
  const brand = useBranding();
  if (brand.logoUrl) return <Image src={brand.logoUrl} alt={brand.name} width={200} height={64} unoptimized className={cn('w-auto object-contain', { sm: 'h-7', md: 'h-10', lg: 'h-12', xl: 'h-16' }[size], className)} />;
  if (brand.name !== 'По Делам') return <span className={cn('break-words font-black', className)}>{brand.name}</span>;
  const sizes = {
    sm: 'text-sm px-2 py-1',
    md: 'text-xl px-2.5 py-1',
    lg: 'text-[32px] px-3 py-1.5',
    xl: 'text-5xl px-4 py-2',
  };

  return (
    <div className={cn("inline-flex items-stretch select-none", className)}>
      <div className={cn(
        "bg-[#111] text-white font-black tracking-tighter leading-none rounded-none flex items-center z-10",
        sizes[size]
      )}>
        <span className="inline-flex items-baseline gap-[0.04em]">
          <span>
            П<span className="sr-only">О</span>
          </span>
          <svg
            className="w-[0.75em] h-[0.90em] -mb-[0.18em] shrink-0"
            viewBox="0 0 100 120"
            fill="currentColor"
            aria-hidden="true"
          >
            <path
              fillRule="evenodd"
              clipRule="evenodd"
              d="M18,0 H82 A18,18 0 0 1 100,18 V78 A18,18 0 0 1 82,96 H66 L50,118 L34,96 H18 A18,18 0 0 1 0,78 V18 A18,18 0 0 1 18,0 Z M27,21 A5,5 0 0 0 22,26 V70 A5,5 0 0 0 27,75 H73 A5,5 0 0 0 78,70 V26 A5,5 0 0 0 73,21 Z"
            />
          </svg>
        </span>
      </div>
      <div className={cn(
        "bg-accent text-black font-black tracking-tighter leading-none rounded-none flex items-center -ml-[1px]",
        sizes[size]
      )}>
        ДЕЛАМ
      </div>
    </div>
  );
}
