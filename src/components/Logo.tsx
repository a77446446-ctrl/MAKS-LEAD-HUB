'use client';
import { useBranding } from '@/components/BrandingProvider';
import Image from 'next/image';
import React from 'react';
import { cn } from '@/lib/utils';

interface LogoProps {
  className?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}

const sizes = {
  sm: 'h-7',
  md: 'h-11',
  lg: 'h-14',
  xl: 'h-16',
} as const;

export function Logo({ className, size = 'lg' }: LogoProps) {
  const brand = useBranding();
  if (brand.logoUrl) {
    return (
      <Image
        src={brand.logoUrl}
        alt={brand.name}
        width={200}
        height={64}
        unoptimized
        className={cn('w-auto max-w-full object-contain select-none', sizes[size], className)}
      />
    );
  }
  if (brand.name !== 'По Делам') {
    return <span className={cn('break-words font-black', className)}>{brand.name}</span>;
  }

  return (
    <Image
      src="/logo-brand.png"
      alt="По Делам"
      width={895}
      height={239}
      unoptimized
      className={cn('w-auto max-w-full object-contain select-none', sizes[size], className)}
    />
  );
}
