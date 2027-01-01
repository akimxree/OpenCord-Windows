// A full bounded container scan, no decompression before dimensions are vetted.
fn protected_photo_dimensions(bytes:&[u8],mime:&str)->Result<(u32,u32),String>{
    const MAX:usize=8*1024*1024;
    let bad=||"Unsupported or oversized protected photograph.".to_string();
    if bytes.len()<12||bytes.len()>MAX{return Err(bad());}
    let be32=|i:usize|bytes.get(i..i+4).and_then(|b|b.try_into().ok()).map(u32::from_be_bytes).ok_or_else(bad);
    let le32=|i:usize|bytes.get(i..i+4).and_then(|b|b.try_into().ok()).map(u32::from_le_bytes).ok_or_else(bad);
    let be16=|i:usize|bytes.get(i..i+2).and_then(|b|b.try_into().ok()).map(u16::from_be_bytes).ok_or_else(bad);
    let le16=|i:usize|bytes.get(i..i+2).and_then(|b|b.try_into().ok()).map(u16::from_le_bytes).ok_or_else(bad);
    let le24=|i:usize|bytes.get(i..i+3).map(|b|u32::from_le_bytes([b[0],b[1],b[2],0])).ok_or_else(bad);
    let (mut w,mut h)=(0u32,0u32);
    match mime {
        "image/png"=>{
            if !bytes.starts_with(b"\x89PNG\r\n\x1a\n"){return Err(bad());}
            let(mut i,mut first,mut end,mut idat)=(8usize,true,false,false);
            while i+12<=bytes.len(){let n=be32(i)? as usize;let t=&bytes[i+4..i+8];if n>bytes.len()-i-12{return Err(bad());}
                if first{if t!=b"IHDR"||n!=13{return Err(bad());}w=be32(i+8)?;h=be32(i+12)?;first=false;}
                else if matches!(t,b"IHDR"|b"acTL"|b"fcTL"|b"fdAT"){return Err(bad());}
                if t==b"IDAT"{idat=true;}i+=n+12;if t==b"IEND"{if n!=0||i!=bytes.len()||!idat{return Err(bad());}end=true;break;}
            }if !end{return Err(bad());}
        },
        "image/jpeg"=>{
            if !bytes.starts_with(&[255,216])||!bytes.ends_with(&[255,217]){return Err(bad());}
            let(mut i,mut found,mut sos)=(2usize,false,false);
            while i<bytes.len(){if bytes[i]!=255{return Err(bad());}i+=1;while i<bytes.len()&&bytes[i]==255{i+=1;}let m=*bytes.get(i).ok_or_else(bad)?;i+=1;
                if matches!(m,0|216|217|208..=215)||i+2>bytes.len(){return Err(bad());}let n=be16(i)? as usize;if n<2||n>bytes.len()-i{return Err(bad());}
                if m==218{if !found{return Err(bad());}sos=true;break;}
                if (192..=207).contains(&m)&&!matches!(m,196|200|204){if found||!matches!(m,192|193|194)||n<8{return Err(bad());}h=be16(i+3)? as u32;w=be16(i+5)? as u32;found=true;}
                i+=n;
            }if !sos{return Err(bad());}
        },
        "image/webp"=>{
            if !bytes.starts_with(b"RIFF")||bytes.get(8..12)!=Some(b"WEBP")||le32(4)? as usize!=bytes.len()-8{return Err(bad());}let mut i=12;let mut canvas=None;
            while i+8<=bytes.len(){let t=&bytes[i..i+4];let n=le32(i+4)? as usize;let o=i+8;
                if n>bytes.len()-o||n+(n&1)>bytes.len()-o{return Err(bad());}
                match t{
                    b"VP8X"=>{if i!=12||n!=10||bytes[o]&2!=0{return Err(bad());}canvas=Some((le24(o+4)?+1,le24(o+7)?+1));},
                    b"ANIM"|b"ANMF"=>return Err(bad()),
                    b"VP8 "=>{if w!=0||h!=0||n<10||bytes[o]&1!=0||bytes.get(o+3..o+6)!=Some(&[0x9d,1,0x2a]){return Err(bad());}w=(le16(o+6)?&0x3fff) as u32;h=(le16(o+8)?&0x3fff) as u32;},
                    b"VP8L"=>{if w!=0||h!=0||n<5||bytes[o]!=0x2f{return Err(bad());}let v=le32(o+1)?;if v>>29!=0{return Err(bad());}w=(v&0x3fff)+1;h=((v>>14)&0x3fff)+1;},
                    _=>{},
                }i=o+n+(n&1);
            }if i!=bytes.len()||canvas.is_some_and(|dims|dims!=(w,h)){return Err(bad());}
        },_=>return Err(bad()),
    }
    if w==0||h==0||w>4096||h>4096||w.saturating_mul(h)>16_777_216{return Err(bad());}Ok((w,h))
}

#[cfg(test)]
mod protected_photo_tests{
 use super::*;
 fn png(w:u32,h:u32,animated:bool)->Vec<u8>{let mut b=b"\x89PNG\r\n\x1a\n".to_vec();let mut d=Vec::new();d.extend(w.to_be_bytes());d.extend(h.to_be_bytes());d.extend([8,2,0,0,0]);
 let chunk=|b:&mut Vec<u8>,name:&[u8;4],d:&[u8]|{b.extend((d.len() as u32).to_be_bytes());b.extend(name);b.extend(d);b.extend([0;4]);};chunk(&mut b,b"IHDR",&d);if animated{chunk(&mut b,b"acTL",&[0;8]);}chunk(&mut b,b"IDAT",&[1]);chunk(&mut b,b"IEND",&[]);b}
 #[test]fn protected_photo_dimensions_are_bounded_and_static(){let p=png(4096,4096,false);assert_eq!(protected_photo_dimensions(&p,"image/png").unwrap(),(4096,4096));assert!(protected_photo_dimensions(&png(4097,1,false),"image/png").is_err());assert!(protected_photo_dimensions(&png(1,1,true),"image/png").is_err());assert!(protected_photo_dimensions(&p,"image/jpeg").is_err());assert!(protected_photo_dimensions(&p[..p.len()-1],"image/png").is_err());
 let jpeg=[255,216,255,192,0,8,8,0,2,0,3,1,255,218,0,2,255,217];assert_eq!(protected_photo_dimensions(&jpeg,"image/jpeg").unwrap(),(3,2));let mut bomb=jpeg;bomb[7]=0xff;assert!(protected_photo_dimensions(&bomb,"image/jpeg").is_err());
 let webp=[82,73,70,70,18,0,0,0,87,69,66,80,86,80,56,76,5,0,0,0,47,2,64,0,0,0];assert_eq!(protected_photo_dimensions(&webp,"image/webp").unwrap(),(3,2));let mut bad=webp;bad[24]=0xff;assert!(protected_photo_dimensions(&bad,"image/webp").is_err());}
}
