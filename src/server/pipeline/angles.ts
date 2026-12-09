import type { StructureCard } from "../db/schema";

/**
 * Góc nội dung dựng sẵn. Mỗi góc là một cấu trúc ba cảnh (mỗi cảnh một clip
 * khoảng 10 giây). Dùng nhiều góc cho cùng một sản phẩm để page mới có 5 video
 * đầu cùng sản phẩm mà không video nào lặp ý video nào.
 */
export type Angle = StructureCard & { id: string; name: string };

export const BUILT_IN_ANGLES: Angle[] = [
  {
    id: "van-de",
    name: "Vấn đề rồi giải pháp",
    summary: "Mở bằng một cái khó quen thuộc, rồi cho thấy sản phẩm xử lý nó.",
    scenes: [
      { purpose: "Nêu một tình huống khó chịu mà người xem từng gặp, chưa nhắc tên sản phẩm.", shot: "Nhân vật trong bối cảnh đang gặp vấn đề, sản phẩm đặt gần đó." },
      { purpose: "Đưa sản phẩm ra và cho thấy nó giải quyết vấn đề thế nào.", shot: "Nhân vật đang dùng sản phẩm, thấy rõ sản phẩm trong tay." },
      { purpose: "Nêu một hai điểm đáng tiền nhất rồi mời xem link ở phần bình luận.", shot: "Nhân vật cầm sản phẩm ngang ngực, nhìn thẳng máy quay." },
    ],
  },
  {
    id: "mo-hop",
    name: "Mở hộp, soi chi tiết",
    summary: "Cho người xem thấy nhận hàng thì có gì và chi tiết nào đáng chú ý.",
    scenes: [
      { purpose: "Giới thiệu vừa nhận hàng và trong hộp có những gì.", shot: "Nhân vật bên bàn, hộp sản phẩm mở, sản phẩm đặt phía trước." },
      { purpose: "Chỉ ra hai chi tiết làm sản phẩm đáng mua.", shot: "Nhân vật cầm sản phẩm lên gần máy quay, tay chỉ vào chi tiết." },
      { purpose: "Dùng thử nhanh, nói cảm nhận và mời xem link ở phần bình luận.", shot: "Nhân vật dùng sản phẩm trong bối cảnh thật." },
    ],
  },
  {
    id: "ba-ly-do",
    name: "Ba lý do nên có",
    summary: "Mỗi cảnh một lý do, ngắn và cụ thể.",
    scenes: [
      { purpose: "Câu mở gây tò mò và lý do thứ nhất.", shot: "Nhân vật cầm sản phẩm, đứng trong bối cảnh sẽ dùng nó." },
      { purpose: "Lý do thứ hai, gắn với một dữ kiện của sản phẩm.", shot: "Cận cảnh sản phẩm đang được dùng." },
      { purpose: "Lý do thứ ba và lời mời xem link ở phần bình luận.", shot: "Nhân vật nhìn máy quay, sản phẩm ở tiền cảnh." },
    ],
  },
  {
    id: "truoc-sau",
    name: "Trước và sau",
    summary: "So sánh lúc chưa có và lúc đã có sản phẩm.",
    scenes: [
      { purpose: "Tả cảnh bất tiện khi chưa có sản phẩm.", shot: "Bối cảnh lộn xộn hoặc thiếu thốn, nhân vật tỏ ra ngán ngẩm." },
      { purpose: "Lắp đặt hoặc bắt đầu dùng sản phẩm, nói nó dễ dùng ra sao.", shot: "Nhân vật thao tác với sản phẩm." },
      { purpose: "Cho thấy kết quả sau khi dùng và mời xem link ở phần bình luận.", shot: "Cùng bối cảnh nhưng gọn gàng, nhân vật hài lòng cạnh sản phẩm." },
    ],
  },
  {
    id: "hoi-dap",
    name: "Trả lời câu hỏi hay gặp",
    summary: "Lấy một câu người mua hay hỏi làm câu mở.",
    scenes: [
      { purpose: "Nhắc lại một câu hỏi người mua hay thắc mắc về loại sản phẩm này.", shot: "Nhân vật nhìn máy quay như đang đọc bình luận, sản phẩm trên bàn." },
      { purpose: "Trả lời bằng dữ kiện của sản phẩm và chỉ cho thấy.", shot: "Nhân vật cầm sản phẩm, chỉ vào phần liên quan." },
      { purpose: "Nói ai hợp với sản phẩm này và mời xem link ở phần bình luận.", shot: "Nhân vật dùng sản phẩm trong bối cảnh thật." },
    ],
  },
  {
    id: "doi-thuong",
    name: "Một ngày dùng thật",
    summary: "Kể như chuyện thường ngày, sản phẩm xuất hiện tự nhiên.",
    scenes: [
      { purpose: "Mở bằng một việc thường ngày của nhân vật có liên quan tới sản phẩm.", shot: "Nhân vật đang làm việc nhà hoặc việc nghề, sản phẩm trong khung hình." },
      { purpose: "Cho thấy sản phẩm giúp việc đó nhẹ hơn ở điểm nào.", shot: "Cận cảnh nhân vật dùng sản phẩm." },
      { purpose: "Nói cảm nhận sau khi dùng và mời xem link ở phần bình luận.", shot: "Nhân vật nghỉ tay, cầm sản phẩm, nhìn máy quay." },
    ],
  },
];

export const angleById = (id: string) => BUILT_IN_ANGLES.find((a) => a.id === id);
