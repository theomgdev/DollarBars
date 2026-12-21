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

## 2. tur: eski paranın solması (21 Aralık, Cahit'in fikri)

Cahit, pozisyon tutan insanların davranışını izleyen bir solma istedi: beklerler, sabırları tükenir, hâlâ bekleyenler
fiyat giriş noktalarına dönünce çıkar. `liquidity.ts`'e iki parça eklendi:

- **Patience solması**: kuvvet yasası (ağırlık ≈ zamanın karekökünün tersi; ayarın onda birinden otuz katına altı yarı
  ömrün karışımı), insan unutması ve gecikme iskontosunda görülen biçim. Ağırlığın çoğu günler içinde gider; ince bir
  kuyruk haftalarca kalır.
- **Geri dönüşte erime**: bir mum bir satırdan geçtiğinde, orada bekleyenin o payı mum kendi parasını eklemeden önce
  silinir (eğilim etkisi: zararda pozisyon tutanlar başa başta çıkar).

Puan: üç uzaklık bandında ortalama alınan yoğun eksi açık tutma oranı (yakın ve uzak eşit sayılır), 2020–26.

| Solma kuralı (ilk 21 piyasa) | Puan | 1–2 / 2–4 / 4–8 X | Puanı > 0 olan piyasa |
|---|---|---|---|
| Yarı ömür 7g (ilk sürüm) | +3,1 | +0,9 / +2,8 / +5,7 | 15/21 |
| Yarı ömür 30g | +2,0 | −0,6 / +0,9 / +5,6 | 15/21 |
| Patience 3g | +3,5 | +1,2 / +3,0 / +6,4 | 18/21 |
| Patience 7g | +2,9 | +0,4 / +2,2 / +6,1 | 18/21 |
| Yarı ömür 7g, %50 erime | +4,6 | +2,8 / +4,5 / +6,5 | 18/21 |
| Yarı ömür 7g, %20 erime | +5,0 | +3,2 / +5,1 / +6,7 | 20/21 |
| Patience 7g, %10 / %20 / %30 / %50 / %100 erime | +5,3 / +5,4 / +5,1 / +4,5 / +3,0 | | 21 / 20 / 20 / 19 / 15 |
| Patience 14g, %20 erime | +4,8 | +2,5 / +4,5 / +7,4 | 19/21 |
| **Patience 3g, %20 erime** | **+5,9** | **+4,1 / +5,9 / +7,6** | **21/21** |

On üç kural denendi, kazanan bu yüzden olduğundan iyi görünür. 22 yeni piyasa çalıştırılmadan önce kural yazıldı: orada
her iki dönemde ilk sürümü geçerse varsayılan olsun.

| Yeni 22 piyasa | Puan | 1–2 / 2–4 / 4–8 X | 2020–22 | 2023–26 | > 0 olan |
|---|---|---|---|---|---|
| Yarı ömür 7g (ilk sürüm) | +1,8 | −0,2 / +0,8 / +5,0 | +2,5 | +1,4 | 15/22 |
| **Patience 3g, %20 erime** | **+3,5** | **+1,6 / +3,3 / +5,7** | **+4,3** | **+3,0** | **19/22** |

Geçti ve varsayılan oldu. İşin çoğunu erime yaptı; patience üstüne biraz ekledi.

**Alıcı mı satıcı mı (Cahit'in ikinci fikri).** `sides.ts` koyu satırları yukarı mumların (≥%60) mı aşağı mumların
(≥%60) mı kurduğuna göre ayırır. İlk 21 piyasada fiyatın üstündeki yukarı-mum satırları daha çok tuttu (%55–56'ya karşı
%51–52), sanki artık zararda olan alıcılar başa başta satıyormuş gibi. Yeni 22'de 2020–22'de tersine döndü (%49'a karşı
%56) ve fiyatın altındaki satırlar istikrarlı bir desen göstermedi. Önceden yazılan kural (iki taraf, iki dönem, yeni
piyasalar) tutmadı; bu yüzden uygulamada yok.

**Yeniden üretmek.** Veri, Growth Compass çalışmasıyla aynı işten gelir (`research/allocation/build-data.mjs`).

```
npx vite-node research/liquidity/levels.ts -- <klasör>[,<klasör>] 2,7,30
npx vite-node research/liquidity/fade.ts -- <klasör>[,<klasör>] ["varyant,varyant"]
npx vite-node research/liquidity/sides.ts -- <klasör>[,<klasör>]
```
