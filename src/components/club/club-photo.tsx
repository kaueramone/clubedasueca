import Image from 'next/image'

// Pre-encoded sizes keep the same cached image through the age check and the home page.
export function ClubPhoto({ story = false }: { story?: boolean }) {
    const file = story ? 'corte-no-terraco' : 'amigos-em-maputo'
    return (
        <picture>
            <source media="(max-width: 700px)" srcSet={`/images/${file}-mobile.webp`} />
            <Image src={`/images/${file}.webp`} unoptimized fill
                loading={story ? 'lazy' : 'eager'} fetchPriority={story ? 'auto' : 'high'}
                alt={story ? 'Quatro amigos passam o baralho para o corte, entre azulejos e uma capulana.'
                    : 'Quatro amigos jogam Sueca num terraço com vista para a baía de Maputo.'}
                style={{ objectFit: 'cover', objectPosition: story ? '50% 50%' : '57% 46%' }} />
        </picture>
    )
}
