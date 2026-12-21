# Liquidity Map: araştırma notu

English version: [README.md](README.md)

**Fikir (Cahit'in).** Bir para mumu sabit bir para dilimidir. Her birini işlem gördüğü fiyatların üstüne serip bir ışın
gibi zamanda ileri taşırsak ve ışınlar üst üste binerse, arka plan paranın sürekli buluştuğu yerde koyulaşır. Bu da,
yalnızca para mumlarından, bekleyen emirlerin nerede durduğuna dair bir ipucu verir.

**Harita ne yapar.** `src/domain/liquidity.ts`. Her mum bir birim ekler: yarısı tepe–dip boyunca, yarısı gövdeye eşit
yayılır. Izgara (yüklenen pencere üzerinde 160 doğrusal fiyat satırı) gerçek zamanda bir yarı ömürle söner (varsayılan
7 gün); i. sütun, i. mum kapandığında bilinenlerdir. Asla geriye bakmaz.

**Sınanan soru.** Fiyat koyu bir banda ulaştığında, açık bir banda göre daha sık geri döner mi?

**Yöntem.** `levels.ts`. Grafiğin yüklediği gibi 90 günlük para mumu pencereleri (günde yaklaşık 48 mum). 14 günlük
ısınmadan sonra her 24 mumda bir, kapanıştan 1–8 tipik hareket uzaktaki her fiyat satırı o sütuna göre etiketlenir
(tipik hareket X = o penceredeki ortanca mum aralığının 3 katı): *yoğun* = sütunun en yoğun satırının en az %60'ı olan
yerel tepe, *açık* = en fazla %20. Fiyatın o satıra 3 gün içinde ulaşması beklenir; ulaştığında hangisinin önce geldiğine
bakılır: geliş yönünün tersine X kadar geri çekilme (*tuttu*) ya da X kadar içinden geçme (*kırıldı*). Hiçbir şey
uydurulmadı. İlk 21 piyasada 2, 7 ve 30 günlük yarı ömre bakıldı; 22 yeni piyasa çalıştırılmadan önce grafik için 7 gün
seçildi.

**Sonuçlar** (dokunuşların tutma oranı; aynı uzaklıkta yoğun ve açık).

| Piyasalar | Dönem | 1–2 X uzakta | 2–4 X uzakta | 4–8 X uzakta |
|---|---|---|---|---|
| İlk 21 | 2020–22 | %52,2 / %50,6 | %55,2 / %52,6 | **%61,5 / %56,1** |
| İlk 21 | 2023–26 | %50,8 / %50,4 | %55,1 / %52,1 | **%59,0 / %53,2** |
| Yeni 22 | 2020–22 | %53,3 / %51,7 | %55,4 / %53,9 | **%62,0 / %57,5** |
| Yeni 22 | 2023–26 | %50,3 / %51,8 | %53,5 / %53,3 | **%60,6 / %55,2** |

Her satırda yaklaşık 3.000–3.500 uzak yoğun dokunuş var; dokunuşlar zamanda örtüştüğü için sayılar kanıttan büyük
görünür.

**Okuma.**
- Fiyattan uzaktaki koyu bir bant, aynı uzaklıktaki açık bir banda göre fiyatı yaklaşık 5 puan daha sık önce geri
  çevirdi; her iki piyasa grubunda ve her iki dönemde.
- Fiyata yakın (1–2 X) fark yoktu; 2–4 X'te küçüktü ve yeni piyasalarda güvenilir değildi.
- Tüm uzaklıklar birlikte alınınca neredeyse avantaj yok (ilk 21, 2023–26: %53,0'a karşı %52,0), çünkü dokunuşların
  çoğu yakında.
- Önceki bir bulgu, "fiyat yoğun bölgelerde daha uzun oyalanıyor", uzaklık eşleştirilince kayboldu: yoğun satırların
  fiyata daha yakın olmasından geliyordu.

**Ne değildir.** Emir defteri değildir (bunun için uygulamanın okumadığı derinlik verisi gerekir), al ya da sat sinyali
de değildir. Paranın nerede buluştuğunu gösteren bir haritadır; uzaktaki koyu bantların dönüş noktası olma eğilimi
mütevazı ama tekrarlanabilir.

**Yeniden üretmek.** Veri, Growth Compass çalışmasıyla aynı işten gelir (`research/allocation/build-data.mjs`).

```
npx vite-node research/liquidity/levels.ts -- <klasör>[,<klasör>] 2,7,30
```
